// Bloque «Mantenimiento» de la página de un objeto o una habitación: sus tareas, las plantillas sugeridas y alta rápida.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useData } from '../db/provider';
import type { MaintenanceWithTarget } from '../db/types';
import { tr } from '../i18n';
import { colors, space, type } from '../theme';
import { Button, IconButton } from '../ui/components';
import { useToast } from '../ui/ToastProvider';
import { suggestTemplates } from './maintenanceCore';
import { BASIS_LABEL } from './maintenanceWords';
import { AddTaskSheet, DoneSheet, EditTaskSheet, TaskRow, type MaintenanceTargetRef } from './MaintenanceSheets';
import { CATALOGUE } from './templates';

export function MaintenanceBlock({ target }: { target: MaintenanceTargetRef }) {
  const data = useData();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<MaintenanceWithTarget | null>(null);
  const [editing, setEditing] = useState<MaintenanceWithTarget | null>(null);
  const q = useQuery({ queryKey: ['maintenance', target.kind, target.id], queryFn: () => data.listMaintenance({ target_kind: target.kind, target_id: target.id }) });
  const tasks = q.data ?? [];
  const suggestions = useMemo(() => suggestTemplates(CATALOGUE, target.name, { target: target.kind, roomKind: target.roomKind })
    .filter((t) => !tasks.some((task) => task.template_id === t.id)), [target, tasks]);
  const refresh = () => qc.invalidateQueries();

  async function quickAdd(id: string) {
    const t = CATALOGUE.templates.find((x) => x.id === id)!;
    await data.addMaintenance({
      target_kind: target.kind, target_id: target.id, title: t.title, every_days: t.every_days ?? null, every_months: t.every_months ?? null,
      anchor_month: t.anchor_month ?? null, basis: t.basis, legal_ref: t.legal_ref ?? null, notes: t.note ?? t.maker_note ?? null, template_id: t.id,
    });
    toast(tr(`Tarea añadida: ${t.title}. Si sabes cuándo se hizo por última vez, apúntalo al marcarla hecha.`, `Task added: ${t.title}. If you know when it was last done, note it when you mark it done.`));
    refresh();
  }

  return (
    <View style={{ gap: space(1.5) }}>
      <View style={styles.head}><Text style={styles.title} accessibilityRole="header">{tr('Mantenimiento', 'Maintenance')}</Text><Button small label={tr('Tarea', 'Task')} icon="add" variant="ghost" onPress={() => setAdding(true)} /></View>
      {tasks.length ? <View style={styles.bleed}>{tasks.map((t) => <TaskRow key={t.id} task={t} showTarget={false} onDone={() => setDone(t)} onEdit={() => setEditing(t)} />)}</View> : null}
      {!tasks.length && !suggestions.length ? <Text style={styles.dim}>{tr('Sin tareas', 'No tasks')}</Text> : null}
      {suggestions.length ? <Text style={styles.dim}>{tr('Sugerencias', 'Suggestions')}</Text> : null}
      {suggestions.map((t) => (
        <View key={t.id} style={styles.suggestion}>
          <Text style={styles.name} numberOfLines={2}>{t.title}</Text><Text style={styles.dim}>{BASIS_LABEL[t.basis]}</Text>
          <IconButton icon="add" label={tr(`Añadir ${t.title}`, `Add ${t.title}`)} onPress={() => { void quickAdd(t.id); }} />
        </View>
      ))}
      <AddTaskSheet visible={adding} onClose={() => setAdding(false)} onSaved={refresh} target={target} />
      <DoneSheet task={done} onClose={() => setDone(null)} onSaved={refresh} />
      <EditTaskSheet task={editing} onClose={() => setEditing(null)} onSaved={refresh} />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  bleed: { marginHorizontal: -space(3) },
  dim: { color: colors.textDim, fontSize: type.f1 },
  suggestion: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  name: { color: colors.text, fontSize: type.f2, flex: 1 },
});
