// «Ficha» del objeto: marca, modelo, número de serie, compra, garantía, manual, consumibles y notas.
// Plegable; sin editar solo enseña lo que está relleno.
import { Ionicons } from '../ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../db/provider';
import type { Consumable, ID, ItemDetails } from '../db/types';
import { english, tr } from '../i18n';
import { colors, space, type } from '../theme';
import { Button, Input } from '../ui/components';
import { Badge, Field, TextField } from '../ui/form';
import { useToast } from '../ui/ToastProvider';
import { formatDay, readDay, relativeDue, todayIso } from './dates';
import { isWebManual } from './familyUri';
import { FamilyRef } from './FamilyRelated';
import { Now, useNow } from './Now';
import { proposed } from './Proposals';
import { daysBetween } from './maintenanceCore';

type Draft = Record<'brand' | 'model' | 'serial' | 'purchase_date' | 'store' | 'price' | 'warranty_until' | 'manual_url' | 'notes', string>;
const EMPTY: Draft = { brand: '', model: '', serial: '', purchase_date: '', store: '', price: '', warranty_until: '', manual_url: '', notes: '' };

export function warrantyLine(until: string | null | undefined): { text: string; active: boolean } | null {
  if (!until) return null;
  const left = daysBetween(todayIso(), until);
  return left >= 0
    ? { text: tr(`Hasta el ${formatDay(until)} (${relativeDue(until)})`, `Until ${formatDay(until)} (${relativeDue(until)})`), active: true }
    : { text: tr(`Terminó el ${formatDay(until)}`, `Ended on ${formatDay(until)}`), active: false };
}

export function ItemCardSection({ itemId }: { itemId: ID }) {
  const data = useData();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['details', itemId], queryFn: () => data.getItemDetails(itemId) });
  const details = q.data ?? null;
  const now = useNow('item', itemId);
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [parts, setParts] = useState<Consumable[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editing) return;
    const d = details;
    setDraft(d ? {
      brand: d.brand ?? '', model: d.model ?? '', serial: d.serial ?? '', purchase_date: d.purchase_date ?? '', store: d.store ?? '',
      price: d.price != null ? String(d.price).replace('.', ',') : '', warranty_until: d.warranty_until ?? '', manual_url: d.manual_url ?? '', notes: d.notes ?? '',
    } : EMPTY);
    setParts(d?.consumables ?? []);
  }, [details, editing]);

  const set = (key: keyof Draft) => (v: string) => setDraft((x) => ({ ...x, [key]: v }));

  async function save() {
    const purchase = readDay(draft.purchase_date);
    const warranty = readDay(draft.warranty_until);
    if (purchase === undefined || warranty === undefined) return setError(tr('Las fechas van como AAAA-MM-DD.', 'Dates go as YYYY-MM-DD.'));
    const price = draft.price.trim() ? Number(draft.price.replace(',', '.')) : null;
    if (price !== null && (!Number.isFinite(price) || price < 0)) return setError(tr('El precio debe ser un número.', 'The price must be a number.'));
    for (const p of parts) if (p.last_bought && readDay(p.last_bought) === undefined) return setError(tr(`${p.name}: la última compra va como AAAA-MM-DD.`, `${p.name}: the last purchase goes as YYYY-MM-DD.`));
    await data.saveItemDetails(itemId, {
      brand: draft.brand, model: draft.model, serial: draft.serial, purchase_date: purchase, store: draft.store, price,
      warranty_until: warranty, ...(warranty !== (details?.warranty_until ?? null) ? { warranty_source: warranty ? 'manual' : null } : {}),
      manual_url: draft.manual_url, notes: draft.notes, consumables: parts,
    });
    setEditing(false);
    setError(null);
    await qc.invalidateQueries();
    toast(tr('Ficha guardada', 'Details saved'));
  }

  const filled = details && (details.brand || details.model || details.serial || details.purchase_date || details.store || details.price != null
    || details.warranty_until || details.manual_url || details.notes || details.consumables.length || details.source_ref || details.warranty_ref);
  const warranty = warrantyLine(details?.warranty_until);

  return (
    <View style={styles.card} {...proposed('card')}>
      <Pressable onPress={() => setOpen(!open)} style={styles.head} accessibilityRole="button" accessibilityLabel={tr('Ficha', 'Details')}>
        <Ionicons name="document-text-outline" size={16} color={colors.textDim} />
        <Text style={styles.title}>{tr('Ficha', 'Details')}</Text>
        {warranty ? <Badge label={warranty.active ? tr('En garantía', 'In warranty') : tr('Sin garantía', 'Out of warranty')} tone={warranty.active ? 'good' : 'dim'} /> : null}
        <View style={{ flex: 1 }} />
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textDim} />
      </Pressable>
      {open && !editing ? (
        <View style={{ gap: space(2) }}>
          {filled || Object.keys(now).some((x) => x.startsWith('card/')) ? <ReadOnly details={details} now={now} /> : <Text style={styles.dim}>{tr('Sin datos todavía: marca, modelo, número de serie, compra, garantía, recambios…', 'Nothing yet: brand, model, serial number, purchase, warranty, spare parts…')}</Text>}
          <Button label={filled ? tr('Editar ficha', 'Edit details') : tr('Rellenar ficha', 'Fill in details')} variant="ghost" onPress={() => setEditing(true)} />
        </View>
      ) : null}
      {open && editing ? (
        <View style={{ gap: space(3) }}>
          <View style={styles.grid}>
            <View style={styles.cell}><TextField label={tr('Marca', 'Brand')} value={draft.brand} onChange={set('brand')} /></View>
            <View style={styles.cell}><TextField label={tr('Modelo', 'Model')} value={draft.model} onChange={set('model')} /></View>
            <View style={styles.cell}><TextField label={tr('Nº de serie', 'Serial no.')} value={draft.serial} onChange={set('serial')} /></View>
            <View style={styles.cell}><TextField label={tr('Fecha de compra', 'Purchase date')} value={draft.purchase_date} onChange={set('purchase_date')} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')} /></View>
            <View style={styles.cell}><TextField label={tr('Tienda', 'Shop')} value={draft.store} onChange={set('store')} /></View>
            <View style={styles.cell}><TextField label={tr('Precio (€)', 'Price (€)')} value={draft.price} onChange={set('price')} keyboard="decimal-pad" /></View>
            <View style={styles.cell}><TextField label={tr('Garantía hasta', 'Warranty until')} value={draft.warranty_until} onChange={set('warranty_until')} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')}
              hint={details?.warranty_source === 'kafka' ? tr('Tomada de Kafka.', 'Taken from Kafka.') : undefined} /></View>
            <View style={styles.cell}><TextField label={tr('Manual (enlace)', 'Manual (link)')} value={draft.manual_url} onChange={set('manual_url')} keyboard="url" placeholder="https://…" /></View>
          </View>
          <Field label={tr('Consumibles y recambios', 'Consumables and spare parts')}>
            <View style={{ gap: space(2) }}>
              {parts.map((p, i) => (
                <View key={i} style={styles.partRow}>
                  <Input style={{ flex: 2, minWidth: 140 }} value={p.name} placeholder={tr('Qué (p. ej. filtro campana)', 'What (e.g. hood filter)')} accessibilityLabel={tr('Consumible', 'Consumable')}
                    onChangeText={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
                  <Input style={{ flex: 1.4, minWidth: 110 }} value={p.spec ?? ''} placeholder={tr('Medida o tipo (3x, CR2032 ×2)', 'Size or type (3x, CR2032 ×2)')} accessibilityLabel={tr('Especificación', 'Specification')}
                    onChangeText={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, spec: v } : x)))} />
                  <Input style={{ width: 64 }} value={p.qty != null ? String(p.qty) : ''} placeholder={tr('Uds.', 'Pcs.')} keyboardType="numeric" accessibilityLabel={tr('Cantidad', 'Quantity')}
                    onChangeText={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, qty: v.trim() ? Number(v) || null : null } : x)))} />
                  <Input style={{ width: 120 }} value={p.last_bought ?? ''} placeholder={tr('Comprado AAAA-MM-DD', 'Bought YYYY-MM-DD')} accessibilityLabel={tr('Última compra', 'Last purchase')}
                    onChangeText={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, last_bought: v || null } : x)))} />
                  <Pressable accessibilityLabel={tr('Quitar consumible', 'Remove consumable')} onPress={() => setParts(parts.filter((_, j) => j !== i))} hitSlop={8}>
                    <Ionicons name="close-circle-outline" size={22} color={colors.textDim} />
                  </Pressable>
                </View>
              ))}
              <Button small icon="add" variant="ghost" label={tr('Recambio', 'Spare part')} onPress={() => setParts([...parts, { name: '', spec: null, qty: null, last_bought: null }])} />
            </View>
          </Field>
          <TextField label={tr('Notas', 'Notes')} value={draft.notes} onChange={set('notes')} multiline />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.actions}>
            <Button label={tr('Guardar ficha', 'Save details')} onPress={save} />
            <Button label={tr('Cancelar', 'Cancel')} variant="ghost" onPress={() => { setEditing(false); setError(null); }} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** Lo que la ficha junta en otra línea o pinta a su manera: si se propone un cambio, sale con su nombre. */
const OTHER: [string, string][] = [['purchase_date', tr('Comprado el', 'Bought on')], ['store', tr('Tienda', 'Shop')], ['manual_url', 'Manual'], ['consumables', tr('Recambios', 'Spare parts')], ['notes', tr('Notas', 'Notes')], ['source_ref', tr('Procede de', 'Comes from')], ['warranty_ref', tr('Papel', 'Paper')]];

function ReadOnly({ details: saved, now }: { details: ItemDetails | null; now: ReturnType<typeof useNow> }) {
  const details = saved ?? ({ consumables: [] } as unknown as ItemDetails);
  const rows: [string, string | null, string?][] = [
    [tr('Marca', 'Brand'), details.brand, 'brand'], [tr('Modelo', 'Model'), details.model, 'model'], [tr('Nº de serie', 'Serial no.'), details.serial, 'serial'],
    [tr('Compra', 'Purchase'), [details.purchase_date ? formatDay(details.purchase_date) : null, details.store].filter(Boolean).join(', ') || null],
    [tr('Precio', 'Price'), details.price != null ? `${details.price.toLocaleString(english ? 'en-GB' : 'es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : null, 'price'],
    [tr('Garantía', 'Warranty'), warrantyLine(details.warranty_until)?.text ?? null, 'warranty_until'],
  ];
  return (
    <View style={{ gap: space(1.5) }}>
      {rows.filter(([, v, field]) => v || (field && now[`card/${field}`])).map(([k, v, field]) => (
        <View key={k} style={styles.kv} {...(field ? proposed(`card/${field}`) : {})}><Text style={styles.k}>{k}</Text>{field && now[`card/${field}`] ? <Now change={now[`card/${field}`]} style={styles.v} lines={0} /> : <Text style={styles.v} selectable>{v}</Text>}</View>
      ))}
      {OTHER.filter(([field]) => now[`card/${field}`]).map(([field, name]) => (
        <View key={field} style={styles.kv} {...proposed(`card/${field}`)}><Text style={styles.k}>{name}</Text><Now change={now[`card/${field}`]} style={styles.v} lines={0} /></View>
      ))}
      {details.manual_url ? (
        <View style={styles.kv}><Text style={styles.k}>Manual</Text>
            {isWebManual(details.manual_url)
            ? <Pressable accessibilityRole="link" style={{ flex: 1 }} onPress={() => { void Linking.openURL(details.manual_url!); }}>
              <Text style={styles.link} numberOfLines={1}>{details.manual_url}</Text>
            </Pressable>
            : <FamilyRef value={details.manual_url} style={styles.v} />}
        </View>
      ) : null}
      {details.consumables.length ? (
        <View style={styles.kv}><Text style={styles.k}>{tr('Recambios', 'Spare parts')}</Text>
          <View style={{ flex: 1, gap: 2 }}>
            {details.consumables.map((c, i) => (
              <Text key={i} style={styles.v}>
                {[c.spec ? `${c.name} (${c.spec})` : c.name, c.qty != null ? tr(`${c.qty} uds.`, `${c.qty} pcs.`) : '', c.last_bought ? tr(`comprado el ${formatDay(c.last_bought)}`, `bought ${formatDay(c.last_bought)}`) : ''].filter(Boolean).join(', ')}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
      {details.notes ? <View style={styles.kv}><Text style={styles.k}>{tr('Notas', 'Notes')}</Text><FamilyRef value={details.notes} style={styles.v} /></View> : null}
      {details.source_ref ? <View style={styles.kv}><Text style={styles.k}>{tr('Procede de', 'Comes from')}</Text><FamilyRef value={details.source_ref} style={styles.v} /></View> : null}
      {details.warranty_ref ? <View style={styles.kv}><Text style={styles.k}>{tr('Papel de la garantía', 'Warranty paper')}</Text><FamilyRef value={details.warranty_ref} style={styles.v} /></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: space(3), gap: space(2) },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  dim: { color: colors.textDim, fontSize: type.f2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  cell: { flexGrow: 1, flexBasis: 220 },
  actions: { flexDirection: 'row', gap: space(2) },
  partRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2) },
  link: { color: colors.text, textDecorationLine: 'underline', fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2, fontWeight: '600' },
  kv: { flexDirection: 'row', gap: space(3), alignItems: 'flex-start' },
  k: { color: colors.textDim, fontSize: type.f2, width: 92 },
  v: { color: colors.text, fontSize: type.f2, flex: 1 },
});
