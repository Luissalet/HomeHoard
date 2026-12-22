import { Ionicons } from '../../src/ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useData } from '../../src/db/provider';
import type { MaintenanceWithTarget } from '../../src/db/types';
import { useSyncStatus } from '../../src/db/useSync';
import { FamilyArrival } from '../../src/features/FamilyArrival';
import { FamilyDetailState } from '../../src/features/FamilyDetailState';
import { styles as marks } from '../../src/features/Now';
import { placeUri, proposed, Proposals, useChanges } from '../../src/features/Proposals';
import { formatDay, todayIso } from '../../src/features/dates';
import { groupOf, type DueGroup } from '../../src/features/maintenanceCore';
import { AddTaskSheet, DoneSheet, EditTaskSheet, GROUP_LABEL, TaskRow } from '../../src/features/MaintenanceSheets';
import { kafkaStatus, runMirror, saveSettings } from '../../src/features/serverApi';
import { tr } from '../../src/i18n';
import { colors, size, space, type } from '../../src/theme';
import { Button, EmptyState } from '../../src/ui/components';
import { Block, Dim, ListTitle, Page } from '../../src/ui/Page';
import { Segmented } from '../../src/ui/form';
import { Toggle } from '../../src/ui/Toggle';
import { useToast } from '../../src/ui/ToastProvider';

type View_ = 'date' | 'place';

export default function MaintenanceScreen() {
  const data = useData();
  const qc = useQueryClient();
  const toast = useToast();
  const sync = useSyncStatus();
  const router = useRouter();
  const params = useLocalSearchParams<{ task?: string; from?: string }>();
  const arrived = params.from === 'hoard' && !!params.task;
  const connected = sync.base !== null && sync.mode !== 'offline' && sync.mode !== 'connecting';
  const [view, setView] = useState<View_>('date');
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<MaintenanceWithTarget | null>(null);
  const [editing, setEditing] = useState<MaintenanceWithTarget | null>(null);
  const q = useQuery({ queryKey: ['maintenance', 'all'], queryFn: () => data.listMaintenance() });
  const mirror = useQuery({ queryKey: ['kafkaStatus', sync.version], enabled: connected, retry: false, queryFn: () => kafkaStatus() });
  const tasks = q.data ?? [];
  const today = todayIso();
  const refresh = () => qc.invalidateQueries();
  const fresh = useChanges().filter((c) => c.op === 'insert' && !c.path && c.uri.startsWith('hoard://homehoard/task/'));

  useEffect(() => {
    if (!arrived && params.task && tasks.length) {
      const t = tasks.find((x) => x.id === params.task);
      if (t) setEditing(t);
    }
  }, [arrived, params.task, tasks]);

  const byGroup = useMemo(() => {
    const out: Record<DueGroup, MaintenanceWithTarget[]> = { overdue: [], month: [], upcoming: [], none: [] };
    for (const t of tasks) out[t.paused ? 'none' : groupOf(t.next_due, today)].push(t);
    return out;
  }, [tasks, today]);
  const byPlace = useMemo(() => {
    const map = new Map<string, MaintenanceWithTarget[]>();
    for (const t of tasks) {
      const key = t.targetPath ?? t.targetName ?? tr('Sin sitio', 'No place');
      map.set(key, [...(map.get(key) ?? []), t]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, 'es'));
  }, [tasks]);

  const mirrorOf = (id: string) => {
    const m = mirror.data?.mirror?.tasks?.[id];
    return connected && mirror.data?.mirror?.enabled && m ? { ok: !!m.ok && !m.closed, error: m.error } : null;
  };
  const row = (t: MaintenanceWithTarget) => {
    const content = <TaskRow task={t} mirror={mirrorOf(t.id)} onDone={() => setDone(t)} onEdit={() => setEditing(t)} />;
    return <FamilyArrival key={t.id} active={arrived && params.task === t.id} title={t.title}>{content}</FamilyArrival>;
  };

  async function toggleMirror(value: boolean) {
    try {
      await saveSettings({ kafka_mirror: value });
      await runMirror();
      await mirror.refetch();
      toast(value ? tr('Los avisos de mantenimiento irán por Kafka', 'Maintenance reminders will go through Kafka') : tr('Avisos por Kafka desactivados', 'Reminders through Kafka turned off'));
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('No se pudo cambiar', 'It could not be changed'));
    }
  }

  async function retry() {
    try {
      const s = await runMirror();
      await mirror.refetch();
      toast(s.mirror?.pending ? tr(`${s.mirror.pending} pendientes: ${s.kafka.message ?? 'Kafka no responde'}`, `${s.mirror.pending} pending: ${s.kafka.message ?? 'Kafka does not answer'}`) : tr('Avisos enviados a Kafka', 'Reminders sent to Kafka'));
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('No se pudo enviar', 'It could not be sent'));
    }
  }

  if (q.isError || (arrived && q.isSuccess && !tasks.some(task => task.id === params.task))) {
    return <FamilyDetailState back={() => router.replace('/maintenance')}
      retry={q.isError ? () => { void q.refetch(); } : undefined} />;
  }

  const st = mirror.data;
  const counts = [byGroup.overdue.length ? tr(`${byGroup.overdue.length} ${byGroup.overdue.length === 1 ? 'vencida' : 'vencidas'}`, `${byGroup.overdue.length} overdue`) : '', byGroup.month.length ? tr(`${byGroup.month.length} este mes`, `${byGroup.month.length} this month`) : '', byGroup.upcoming.length ? tr(`${byGroup.upcoming.length} ${byGroup.upcoming.length === 1 ? 'próxima' : 'próximas'}`, `${byGroup.upcoming.length} upcoming`) : ''].filter(Boolean).join(', ');
  return (
    <Page title={tr('Mantenimiento', 'Maintenance')} count={counts} above={<Proposals uri={placeUri('home', 'tasks')} />}
      search={<Segmented<View_> options={[{ key: 'date', label: tr('Por fecha', 'By date') }, { key: 'place', label: tr('Por sitio', 'By place') }]} value={view} onChange={setView} />}
      tools={[{ label: tr('Tarea', 'Task'), icon: 'add', primary: true, onPress: () => setAdding(true) }]}
      inspector={
        <Block title={tr('Avisos', 'Reminders')}>
          {connected ? (
            <>
              <View style={styles.switchRow}>
                <Text style={styles.rowTitle}>{tr('Avisar mediante Kafka', 'Remind through Kafka')}</Text>
                <Toggle value={st?.settings.kafka_mirror ?? true} onChange={toggleMirror} label={tr('Avisar mediante Kafka', 'Remind through Kafka')} />
              </View>
              <Dim>{tr('Cada tarea pasa a Kafka como plazo, con su base legal, y él avisa por sus canales.', 'Each task goes to Kafka as a deadline, with its legal basis, and it reminds you through its channels.')}</Dim>
              {st ? <Dim>{st.kafka.reachable ? tr('Kafka responde.', 'Kafka answers.') : st.kafka.message ?? tr('Kafka no responde.', 'Kafka does not answer.')}{st.mirror ? tr(` ${st.mirror.mirrored} en Kafka, ${st.mirror.pending} pendientes.`, ` ${st.mirror.mirrored} in Kafka, ${st.mirror.pending} pending.`) : ''}</Dim>
                : mirror.error ? <Dim>{(mirror.error as Error).message}</Dim> : null}
              {st?.mirror?.pending ? <Button label={tr('Reintentar', 'Retry')} variant="ghost" onPress={retry} /> : null}
            </>
          ) : <Dim>{tr('Los avisos los envía el ordenador a través de Kafka.', 'The computer sends the reminders through Kafka.')}</Dim>}
        </Block>
      }>
      {!tasks.length && !q.isLoading ? (
        <EmptyState title={tr('No hay tareas', 'No tasks')} subtitle={tr('Añade la revisión de la caldera, purgar radiadores o limpiar filtros. Las plantillas dicen si es obligación legal o recomendación.', 'Add the boiler service, bleeding radiators or cleaning filters. The templates say whether it is a legal duty or advice.')} />
      ) : null}
      {view === 'date'
        ? (['overdue', 'month', 'upcoming', 'none'] as DueGroup[]).filter((g) => byGroup[g].length).map((g) => <React.Fragment key={g}><ListTitle>{g === 'none' ? tr('En pausa', 'Paused') : GROUP_LABEL[g]}</ListTitle>{byGroup[g].map(row)}</React.Fragment>)
        : byPlace.map(([place, list]) => <React.Fragment key={place}><ListTitle>{place}</ListTitle>{list.map(row)}</React.Fragment>)}
      {fresh.length ? <ListTitle>{tr('Propuestas', 'Proposed')}</ListTitle> : null}
      {fresh.map((c) => { const t = c.after as { title?: string; next_due?: string | null }; return (
        <View key={c.id} style={styles.fresh} {...proposed('*', c.uri)}><Ionicons name="add" size={16} color={colors.good} /><Text style={[styles.name, marks.ins]} numberOfLines={1}>{t.title}</Text><Text style={styles.when}>{t.next_due ? formatDay(t.next_due) : ''}</Text></View>
      ); })}
      <AddTaskSheet visible={adding} onClose={() => setAdding(false)} onSaved={refresh} />
      <DoneSheet task={done} onClose={() => setDone(null)} onSaved={refresh} />
      <EditTaskSheet task={editing} onClose={() => setEditing(null)} onSaved={refresh} />
    </Page>
  );
}

const styles = StyleSheet.create({
  rowTitle: { color: colors.text, fontSize: type.f2, flex: 1 },
  fresh: { flexDirection: 'row', alignItems: 'center', gap: space(2.5), minHeight: size.row, paddingHorizontal: space(3), borderBottomWidth: 1, borderBottomColor: colors.border },
  name: { fontSize: type.f2, fontWeight: '500', flexShrink: 1 },
  when: { color: colors.textDim, fontSize: type.f1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
});
