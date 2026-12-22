// Mantenimiento: fila de tarea, hojas para añadir (plantilla o personalizada), marcar hecho y editar.
import { Ionicons } from '../ui/Icon';
import { useQuery } from '@tanstack/react-query';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../db/provider';
import type { ID, MaintenanceBasis, MaintenanceTarget, MaintenanceWithTarget } from '../db/types';
import { english, tr } from '../i18n';
import { colors, radius, size, space, type, useWide } from '../theme';
import { Button, Input, merge } from '../ui/components';
import { thing } from './houseGestures';
import { Now, styles as marks, useNow } from './Now';
import { placeUri, proposed } from './Proposals';
import { Badge, Field, Segmented, TextField, type Tone } from '../ui/form';
import { useToast } from '../ui/ToastProvider';
import { SheetShell } from './CreateSheets';
import { formatDay, msFromDay, readDay, relativeDue, todayIso } from './dates';
import { BASIS_LABEL, intervalText } from './maintenanceWords';
import { groupOf, MONTHS, suggestTemplates, templateSource, type DueGroup, type MaintenanceTemplate } from './maintenanceCore';
import { CATALOGUE, TEMPLATES } from './templates';

export const GROUP_LABEL: Record<DueGroup, string> = { overdue: tr('Vencidas', 'Overdue'), month: tr('Este mes', 'This month'), upcoming: tr('Próximas', 'Upcoming'), none: tr('Sin fecha', 'No date') };
export const GROUP_TONE: Record<DueGroup, Tone> = { overdue: 'danger', month: 'warn', upcoming: 'dim', none: 'dim' };
export const BASIS_TONE: Record<MaintenanceBasis, Tone> = { law: 'info', maker: 'warn', advice: 'dim' };

export interface MaintenanceTargetRef {
  kind: MaintenanceTarget;
  id: ID;
  name: string;
  roomKind?: string | null;
}

/** Una tarea: título, dónde, cuándo toca, base (ley / fabricante / recomendación) y acciones. */
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function TaskRow({ task, onDone, onEdit, showTarget = true, mirror }: {
  task: MaintenanceWithTarget;
  onDone: () => void;
  onEdit: () => void;
  showTarget?: boolean;
  mirror?: { ok: boolean | null; error: string | null } | null;
}) {
  const wide = useWide();
  const now = useNow('task', task.id);
  const every = now.every_months ?? now.every_days;
  const group = groupOf(task.next_due, todayIso());
  const when = task.paused ? tr('En pausa', 'Paused') : task.next_due ? `${formatDay(task.next_due)} (${relativeDue(task.next_due)})` : GROUP_LABEL[group];
  const facts = [showTarget ? task.targetPath : null, every ? null : intervalText(task), task.basis === 'law' ? `${tr('obligación legal', 'legal duty')}${task.legal_ref ? ` (${task.legal_ref})` : ''}` : task.basis === 'maker' ? tr('lo pide el fabricante', 'the maker asks for it') : null, mirror?.error ? tr('sin enviar a Kafka', 'not sent to Kafka') : null].filter(Boolean).join(', ');
  const due = now.next_due ? <Now change={now.next_due} style={styles.dim} /> : <Text style={[styles.dim, group === 'overdue' && !task.paused && { color: colors.danger }]} numberOfLines={1}>{when}</Text>;
  return (
    <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel={tr(`Tarea ${task.title}`, `Task ${task.title}`)} style={styles.row} {...merge(thing('task', task.id, task.title, proposed('*', placeUri('task', task.id))), 'lookRow')}>
      <View style={wide && showTarget ? styles.wideText : styles.stack}>
        <Now change={now[''] ? { ...now[''], before: task.title, after: '' } : now.title} style={styles.rowTitle}>{task.title}</Now>
        <Text style={[styles.dim, wide && showTarget ? { flex: 1 } : null]} numberOfLines={1}>{every ? <><Text style={marks.del}>{intervalText(task)}</Text> <Text style={marks.ins}>{intervalText({ ...task, every_days: null, every_months: null, [every.path]: every.after as number })}</Text>, </> : null}{facts}</Text>
        {!(wide && showTarget) ? due : null}
      </View>
      {wide && showTarget ? due : null}
      {!task.paused ? <Button small label={tr('Hecho', 'Done')} icon="checkmark" variant="ghost" onPress={onDone} /> : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------- añadir
type IntervalUnit = 'days' | 'months';

export function AddTaskSheet({ visible, onClose, onSaved, target }: {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
  target?: MaintenanceTargetRef | null;
}) {
  const data = useData();
  const toast = useToast();
  const [picked, setPicked] = useState<MaintenanceTargetRef | null>(target ?? null);
  const [targetKind, setTargetKind] = useState<MaintenanceTarget>(target?.kind ?? 'item');
  const [query, setQuery] = useState('');
  const [template, setTemplate] = useState<MaintenanceTemplate | null>(null);
  const [custom, setCustom] = useState(false);
  const [title, setTitle] = useState('');
  const [every, setEvery] = useState('12');
  const [unit, setUnit] = useState<IntervalUnit>('months');
  const [anchor, setAnchor] = useState<number | null>(null);
  const [basis, setBasis] = useState<MaintenanceBasis>('advice');
  const [legalRef, setLegalRef] = useState('');
  const [lastDone, setLastDone] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setPicked(target ?? null);
    setTargetKind(target?.kind ?? 'item');
    setQuery('');
    setTemplate(null);
    setCustom(false);
    setTitle('');
    setEvery('12');
    setUnit('months');
    setAnchor(null);
    setBasis('advice');
    setLegalRef('');
    setLastDone('');
    setNotes('');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const choices = useQuery({
    queryKey: ['maintTargets', targetKind, query, visible],
    enabled: visible && !picked,
    queryFn: async (): Promise<MaintenanceTargetRef[]> => {
      if (targetKind === 'item') {
        const items = await data.searchItems(query.trim());
        return items.slice(0, 12).map((i) => ({ kind: 'item', id: i.id, name: i.name }));
      }
      if (targetKind === 'room') {
        const rooms = await data.listAllRooms();
        return rooms.map((r) => ({ kind: 'room', id: r.room.id, name: r.label, roomKind: r.room.kind }));
      }
      const homes = await data.listHomes();
      return homes.map((h) => ({ kind: 'home', id: h.id, name: h.name }));
    },
  });

  const suggested = useMemo(() => (picked ? suggestTemplates(CATALOGUE, picked.name, { target: picked.kind, roomKind: picked.roomKind }) : []), [picked]);
  const others = useMemo(() => TEMPLATES.filter((t) => !suggested.includes(t) && (!picked || t.target_kinds.includes(picked.kind))), [suggested, picked]);

  function chooseTemplate(t: MaintenanceTemplate) {
    setTemplate(t);
    setCustom(false);
    setTitle(t.title);
    setEvery(String(t.every_days ?? t.every_months ?? 12));
    setUnit(t.every_days ? 'days' : 'months');
    setAnchor(t.anchor_month ?? null);
    setBasis(t.basis);
    setLegalRef(t.legal_ref ?? '');
    setNotes(t.note ?? t.maker_note ?? '');
  }

  async function save() {
    if (!picked) return setError(tr('Elige dónde se hace.', 'Choose where it is done.'));
    const n = Number(every);
    if (!title.trim()) return setError(tr('Falta el título.', 'The title is missing.'));
    if (!Number.isInteger(n) || n < 1 || n > (unit === 'days' ? 3650 : 240)) return setError(tr('Indica cada cuánto (un número entero).', 'Say how often (a whole number).'));
    if (basis === 'law' && !legalRef.trim()) return setError(tr('Una obligación legal necesita su norma.', 'A legal duty needs its regulation.'));
    const last = readDay(lastDone);
    if (last === undefined) return setError(tr('La última vez debe ser una fecha AAAA-MM-DD.', 'The last time must be a date, YYYY-MM-DD.'));
    await data.addMaintenance({
      target_kind: picked.kind, target_id: picked.id, title: title.trim(),
      every_days: unit === 'days' ? n : null, every_months: unit === 'months' ? n : null, anchor_month: anchor,
      basis, legal_ref: legalRef.trim() || null, notes: notes.trim() || null, template_id: template?.id ?? null,
      last_done_at: last ? msFromDay(last) : null,
    });
    toast(tr(`Tarea añadida: ${title.trim()}`, `Task added: ${title.trim()}`));
    onSaved();
    onClose();
  }

  const editing = template !== null || custom;

  return (
    <SheetShell title={tr('Nueva tarea de mantenimiento', 'New maintenance task')} visible={visible} onClose={onClose}>
      {!picked ? (
        <View style={{ gap: space(3) }}>
          <Segmented<MaintenanceTarget>
            options={[{ key: 'item', label: tr('Objeto', 'Item') }, { key: 'room', label: tr('Habitación', 'Room') }, { key: 'home', label: tr('Vivienda', 'Home') }]}
            value={targetKind}
            onChange={setTargetKind}
          />
          {targetKind === 'item' ? <Input placeholder={tr('Busca el objeto (p. ej. caldera)', 'Find the item (e.g. boiler)')} value={query} onChangeText={setQuery} accessibilityLabel={tr('Buscar objeto', 'Find item')} /> : null}
          {(choices.data ?? []).map((c) => (
            <Pressable key={c.id} style={styles.choice} accessibilityRole="button" onPress={() => setPicked(c)}>
              <Ionicons name={c.kind === 'item' ? 'cube-outline' : c.kind === 'room' ? 'grid-outline' : 'home-outline'} size={18} color={colors.accent} />
              <Text style={styles.rowTitle}>{c.name}</Text>
            </Pressable>
          ))}
          {choices.data && !choices.data.length ? <Text style={styles.dim}>{tr('No hay nada con ese nombre.', 'Nothing with that name.')}</Text> : null}
        </View>
      ) : (
        <View style={{ gap: space(3) }}>
          <View style={styles.pickedRow}>
            <Text style={styles.dim}>{tr('Para', 'For')}</Text>
            <Text style={styles.rowTitle}>{picked.name}</Text>
            {!target ? <Pressable onPress={() => setPicked(null)}><Text style={styles.link}>{tr('Cambiar', 'Change')}</Text></Pressable> : null}
          </View>
          {!editing ? (
            <View style={{ gap: space(2) }}>
              {suggested.length ? <Text style={styles.section}>{tr(`Para ${picked.name}`, `For ${picked.name}`)}</Text> : null}
              {suggested.map((t) => <TemplateRow key={t.id} t={t} onPress={() => chooseTemplate(t)} />)}
              <Text style={styles.section}>{tr('Otras plantillas', 'Other templates')}</Text>
              {others.map((t) => <TemplateRow key={t.id} t={t} onPress={() => chooseTemplate(t)} />)}
              <Button label={tr('Tarea personalizada', 'Custom task')} variant="ghost" onPress={() => { setCustom(true); setTemplate(null); }} />
              <Text style={styles.dim}>{tr(`Revisadas el ${formatDay(CATALOGUE.verified)}. Solo son obligatorias las marcadas así.`, `Checked on ${formatDay(CATALOGUE.verified)}. Only the ones marked as a legal duty are compulsory.`)}</Text>
            </View>
          ) : (
            <View style={{ gap: space(3) }}>
              {template ? <Text style={styles.ref}>{templateSource(CATALOGUE, template)}</Text> : null}
              <TextField label={tr('Título', 'Title')} value={title} onChange={setTitle} placeholder={tr('p. ej. Revisar la caldera', 'e.g. Service the boiler')} />
              <Field label={tr('Cada cuánto', 'How often')}>
                <View style={{ flexDirection: 'row', gap: space(2), alignItems: 'center' }}>
                  <Input value={every} onChangeText={setEvery} keyboardType="numeric" style={{ width: 80 }} accessibilityLabel={tr('Intervalo', 'Interval')} />
                  <Segmented<IntervalUnit> options={[{ key: 'days', label: tr('días', 'days') }, { key: 'months', label: tr('meses', 'months') }]} value={unit} onChange={setUnit} />
                </View>
              </Field>
              <Field label={tr('Mes en el que toca (opcional)', 'Month it falls in (optional)')}>
                <Segmented<number> options={[{ key: 0, label: tr('Ninguno', 'None') }, ...MONTHS.map((m, i) => ({ key: i + 1, label: english ? EN_MONTHS[i] : m.slice(0, 3) }))]}
                  value={anchor ?? 0} onChange={(v) => setAnchor(v || null)} />
              </Field>
              <Field label={tr('Por qué', 'Why')}>
                <Segmented<MaintenanceBasis> options={[{ key: 'advice', label: tr('Recomendación', 'Advice') }, { key: 'maker', label: tr('Fabricante', 'Maker') }, { key: 'law', label: tr('Obligación legal', 'Legal duty') }]}
                  value={basis} onChange={setBasis} />
              </Field>
              {basis !== 'advice' ? <TextField label={basis === 'law' ? tr('Norma', 'Regulation') : tr('Referencia del fabricante', 'Maker\'s reference')} value={legalRef} onChange={setLegalRef}
                placeholder={basis === 'law' ? tr('p. ej. RITE (RD 1027/2007), IT 3.3', 'e.g. RITE (RD 1027/2007), IT 3.3') : tr('p. ej. manual, página 12', 'e.g. manual, page 12')} multiline /> : null}
              <TextField label={tr('Última vez que se hizo (opcional)', 'Last time it was done (optional)')} value={lastDone} onChange={setLastDone} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')}
                hint={tr('Si no lo sabes, toca desde hoy.', 'If you do not know, it is due from today.')} />
              <TextField label={tr('Notas', 'Notes')} value={notes} onChange={setNotes} multiline />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button label={tr('Añadir tarea', 'Add task')} onPress={save} />
              <Button label={tr('Volver a las plantillas', 'Back to the templates')} variant="ghost" onPress={() => { setTemplate(null); setCustom(false); setError(null); }} />
            </View>
          )}
        </View>
      )}
    </SheetShell>
  );
}

function TemplateRow({ t, onPress }: { t: MaintenanceTemplate; onPress: () => void }) {
  return (
    <Pressable style={styles.choice} accessibilityRole="button" accessibilityLabel={tr(`Plantilla ${t.title}`, `Template ${t.title}`)} onPress={onPress}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.rowTitle}>{t.title}</Text>
        <View style={styles.badges}>
          <Badge label={BASIS_LABEL[t.basis]} tone={BASIS_TONE[t.basis]} />
          <Text style={styles.dim}>{intervalText(t)}</Text>
        </View>
        <Text style={styles.ref} numberOfLines={3}>{templateSource(CATALOGUE, t)}</Text>
      </View>
      <Ionicons name="add-circle-outline" size={22} color={colors.accent} />
    </Pressable>
  );
}

// ---------------------------------------------------------------- hecho
export function DoneSheet({ task, onClose, onSaved }: { task: MaintenanceWithTarget | null; onClose: () => void; onSaved: () => void }) {
  const data = useData();
  const toast = useToast();
  const [day, setDay] = useState('');
  const [note, setNote] = useState('');
  const [cost, setCost] = useState('');
  const [who, setWho] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (task) {
      setDay(todayIso());
      setNote('');
      setCost('');
      setWho('');
      setError(null);
    }
  }, [task]);
  if (!task) return null;
  async function save() {
    const d = readDay(day);
    if (!d) return setError(tr('Indica la fecha AAAA-MM-DD.', 'Give the date as YYYY-MM-DD.'));
    const c = cost.trim() ? Number(cost.replace(',', '.')) : null;
    if (c !== null && (!Number.isFinite(c) || c < 0)) return setError(tr('El coste debe ser un número.', 'The cost must be a number.'));
    const updated = await data.markMaintenanceDone(task!.id, { done_at: d === todayIso() ? Date.now() : msFromDay(d), note: note.trim() || null, cost: c, who: who.trim() || null });
    toast(tr(`Hecho. Próxima vez: ${formatDay(updated?.next_due)}`, `Done. Next time: ${formatDay(updated?.next_due)}`));
    onSaved();
    onClose();
  }
  return (
    <SheetShell title={tr(`Hecho: ${task.title}`, `Done: ${task.title}`)} visible onClose={onClose}>
      <TextField label={tr('Fecha', 'Date')} value={day} onChange={setDay} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')} />
      <TextField label={tr('Nota (opcional)', 'Note (optional)')} value={note} onChange={setNote} multiline />
      <TextField label={tr('Coste en euros (opcional)', 'Cost in euros (optional)')} value={cost} onChange={setCost} keyboard="decimal-pad" />
      <TextField label={tr('Quién lo hizo (opcional)', 'Who did it (optional)')} value={who} onChange={setWho} placeholder={tr('p. ej. empresa de mantenimiento', 'e.g. maintenance company')} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label={tr('Marcar hecho', 'Mark as done')} onPress={save} />
    </SheetShell>
  );
}

// ---------------------------------------------------------------- editar
export function EditTaskSheet({ task, onClose, onSaved }: { task: MaintenanceWithTarget | null; onClose: () => void; onSaved: () => void }) {
  const data = useData();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [every, setEvery] = useState('');
  const [unit, setUnit] = useState<IntervalUnit>('months');
  const [anchor, setAnchor] = useState<number | null>(null);
  const [nextDue, setNextDue] = useState('');
  const [notes, setNotes] = useState('');
  const [basis, setBasis] = useState<MaintenanceBasis>('advice');
  const [legalRef, setLegalRef] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const log = useQuery({ queryKey: ['maintLog', task?.id], enabled: !!task, queryFn: () => data.listMaintenanceLog(task!.id) });
  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setEvery(String(task.every_days ?? task.every_months ?? 12));
    setUnit(task.every_days ? 'days' : 'months');
    setAnchor(task.anchor_month);
    setNextDue(task.next_due_manual ? task.next_due ?? '' : '');
    setNotes(task.notes ?? '');
    setBasis(task.basis);
    setLegalRef(task.legal_ref ?? '');
    setConfirmDelete(false);
    setError(null);
  }, [task]);
  if (!task) return null;
  async function save() {
    const n = Number(every);
    if (!title.trim()) return setError(tr('Falta el título.', 'The title is missing.'));
    if (!Number.isInteger(n) || n < 1) return setError(tr('Indica cada cuánto (un número entero).', 'Say how often (a whole number).'));
    const due = readDay(nextDue);
    if (due === undefined) return setError(tr('La próxima fecha debe ser AAAA-MM-DD o quedar vacía.', 'The next date must be YYYY-MM-DD or empty.'));
    if (basis === 'law' && !legalRef.trim()) return setError(tr('Una obligación legal necesita su norma.', 'A legal duty needs its regulation.'));
    await data.updateMaintenance(task!.id, {
      title, every_days: unit === 'days' ? n : undefined, every_months: unit === 'months' ? n : undefined, anchor_month: anchor,
      next_due: due, notes: notes.trim() || null, basis, legal_ref: legalRef.trim() || null,
    });
    toast(tr('Tarea guardada', 'Task saved'));
    onSaved();
    onClose();
  }
  async function togglePause() {
    await data.updateMaintenance(task!.id, { paused: !task!.paused });
    toast(task!.paused ? tr('Tarea reanudada', 'Task resumed') : tr('Tarea en pausa: no se avisa', 'Task paused: no reminders'));
    onSaved();
    onClose();
  }
  return (
    <SheetShell title={tr('Editar tarea', 'Edit task')} visible onClose={onClose}>
      {task.targetPath ? <Text style={styles.dim}>{task.targetPath}</Text> : null}
      <TextField label={tr('Título', 'Title')} value={title} onChange={setTitle} />
      <Field label={tr('Cada cuánto', 'How often')}>
        <View style={{ flexDirection: 'row', gap: space(2), alignItems: 'center' }}>
          <Input value={every} onChangeText={setEvery} keyboardType="numeric" style={{ width: 80 }} accessibilityLabel={tr('Intervalo', 'Interval')} />
          <Segmented<IntervalUnit> options={[{ key: 'days', label: tr('días', 'days') }, { key: 'months', label: tr('meses', 'months') }]} value={unit} onChange={setUnit} />
        </View>
      </Field>
      <Field label={tr('Mes en el que toca', 'Month it falls in')}>
        <Segmented<number> options={[{ key: 0, label: tr('Ninguno', 'None') }, ...MONTHS.map((m, i) => ({ key: i + 1, label: english ? EN_MONTHS[i] : m.slice(0, 3) }))]}
          value={anchor ?? 0} onChange={(v) => setAnchor(v || null)} />
      </Field>
      <TextField label={tr('Próxima fecha fijada a mano', 'Next date set by hand')} value={nextDue} onChange={setNextDue} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')}
        hint={tr(`Vacía: se calcula (ahora ${formatDay(task.next_due)}).`, `Empty: worked out (now ${formatDay(task.next_due)}).`)} />
      <Field label={tr('Por qué', 'Why')}>
        <Segmented<MaintenanceBasis> options={[{ key: 'advice', label: tr('Recomendación', 'Advice') }, { key: 'maker', label: tr('Fabricante', 'Maker') }, { key: 'law', label: tr('Obligación legal', 'Legal duty') }]}
          value={basis} onChange={setBasis} />
      </Field>
      {basis !== 'advice' ? <TextField label={basis === 'law' ? tr('Norma', 'Regulation') : tr('Referencia del fabricante', 'Maker\'s reference')} value={legalRef} onChange={setLegalRef} multiline /> : null}
      <TextField label={tr('Notas', 'Notes')} value={notes} onChange={setNotes} multiline />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.badges}>
        <Button label={tr('Guardar', 'Save')} onPress={save} />
        <Button label={task.paused ? tr('Reanudar', 'Resume') : tr('Pausar', 'Pause')} variant="ghost" onPress={togglePause} />
      </View>
      <Text style={styles.section}>{tr('Historial', 'History')}</Text>
      {(log.data ?? []).length ? (log.data ?? []).map((l) => (
        <Text key={l.id} style={styles.dim}>
          {[formatDay(todayIso(l.done_at)), l.who, l.cost != null ? `${l.cost.toLocaleString(english ? 'en-GB' : 'es-ES')} €` : '', l.note].filter(Boolean).join(', ')}
        </Text>
      )) : <Text style={styles.dim}>{tr('Aún no se ha marcado como hecha.', 'Not marked as done yet.')}</Text>}
      {confirmDelete ? (
        <View style={{ gap: space(2) }}>
          <Text style={styles.warn}>{tr('Se borra la tarea y deja de avisarse. ¿Seguro?', 'The task is deleted and its reminders stop. Are you sure?')}</Text>
          <Button label={tr('Sí, borrar tarea', 'Yes, delete task')} variant="danger" onPress={async () => { await data.deleteMaintenance(task.id); toast(tr('Tarea borrada', 'Task deleted')); onSaved(); onClose(); }} />
        </View>
      ) : (
        <Button label={tr('Borrar tarea', 'Delete task')} variant="ghost" onPress={() => setConfirmDelete(true)} />
      )}
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), minHeight: size.row, paddingHorizontal: space(3), borderBottomWidth: 1, borderBottomColor: colors.border },
  wideText: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space(3), minWidth: 0 },
  stack: { flex: 1, minWidth: 0, gap: 1, paddingVertical: 6 },
  rowTitle: { color: colors.text, fontSize: type.f2, fontWeight: '500', flexShrink: 0, maxWidth: '100%' },
  dim: { color: colors.textDim, fontSize: type.f1 },
  ref: { color: colors.textDim, fontSize: type.f1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5), alignItems: 'center' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space(3), minHeight: size.row, paddingVertical: space(1.5), borderBottomWidth: 1, borderBottomColor: colors.border },
  pickedRow: { flexDirection: 'row', alignItems: 'center', gap: space(2), flexWrap: 'wrap' },
  link: { color: colors.text, textDecorationLine: 'underline', fontSize: type.f2 },
  section: { color: colors.textDim, fontSize: type.f1, fontWeight: '600', marginTop: space(2) },
  error: { color: colors.danger, fontSize: type.f2, fontWeight: '600' },
  warn: { color: colors.text, fontSize: type.f2, textAlign: 'center' },
});
