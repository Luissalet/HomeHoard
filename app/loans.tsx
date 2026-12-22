import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useData } from '../src/db/provider';
import { useSyncStatus } from '../src/db/useSync';
import { formatDay, readDay, relativeDue, todayIso } from '../src/features/dates';
import { FamilyArrival } from '../src/features/FamilyArrival';
import { FamilyRef } from '../src/features/FamilyRelated';
import { thing } from '../src/features/houseGestures';
import { ItemPicker } from '../src/features/ItemPicker';
import { flushLocal, uiCall } from '../src/features/serverApi';
import { tr } from '../src/i18n';
import { colors, space, type, useWide } from '../src/theme';
import { Button, EmptyState, Input, NavRow, Stepper } from '../src/ui/components';
import { Field } from '../src/ui/form';
import { Block, Datum, ListTitle, Note, Page, PhoneDetail } from '../src/ui/Page';

type Loan = {
  id: string;
  item_id: string;
  item_name: string;
  borrower: string;
  remaining: number;
  due: string | null;
  return_location: string;
  contact?: string | null;
  commitment_id?: string;
  commitment_closed?: boolean;
};
type Contact = { id: string; uri: string; name: string };
type LoanList = { loans: Loan[]; available: number | null; loaned: Record<string, number> };

const place = (path: string) => path.split(' › ').slice(-2).join(' › ');

export default function LoansScreen() {
  const { item, loan, from } = useLocalSearchParams<{ item?: string; loan?: string; from?: string }>();
  const router = useRouter();
  const data = useData();
  const wide = useWide();
  const online = useSyncStatus().mode === 'online';
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<string | null>(loan ?? null);
  const itemQuery = useQuery({ queryKey: ['item', item], queryFn: () => data.getItem(item!), enabled: Boolean(item) });
  const loans = useQuery({
    queryKey: ['loans', item, loan],
    enabled: online,
    queryFn: () => uiCall<LoanList>('home_loans', loan ? { loan, history: true } : item ? { item, history: true } : {}),
  });
  const rows = loans.data?.loans ?? [];
  const open = rows.filter((x) => x.remaining > 0);
  const back = rows.filter((x) => !x.remaining);
  const picked = rows.find((x) => x.id === (chosen ?? loan));
  const today = todayIso();
  const row = (x: Loan) => {
    const late = x.remaining > 0 && !!x.due && x.due < today;
    return (
      <FamilyArrival key={x.id} active={from === 'hoard' && loan === x.id} title={x.item_name}>
        <NavRow title={x.remaining > 1 ? `${x.item_name} ×${x.remaining}` : x.item_name} about={x.borrower} selected={wide ? picked?.id === x.id : undefined}
          subtitle={!x.remaining ? tr('devuelto', 'returned') : x.due ? `${formatDay(x.due)} (${relativeDue(x.due)})` : tr('sin fecha', 'no date')} warn={late}
          mark={thing('loan', x.id, `${x.item_name}, ${x.borrower}`)} onPress={() => setChosen(x.id)} />
      </FamilyArrival>
    );
  };
  const detail = picked ? <LoanDetail key={picked.id + picked.remaining} loan={picked} onOpen={() => router.push({ pathname: '/item/[id]', params: { id: picked.item_id } })} /> : null;
  const available = loans.data?.available;
  const lend = item && online && available != null ? <LendForm item={item} available={available} /> : null;
  return (
    <Page title={itemQuery.data ? tr(`Préstamos de ${itemQuery.data.name}`, `Loans of ${itemQuery.data.name}`) : tr('Préstamos', 'Loans')} count={open.length || null} back={!!(item || loan)}
      tools={[
        !item && online && { label: tr('Prestar', 'Lend'), icon: 'add', primary: true, onPress: () => setPicking(true) },
        !!(item || loan) && { label: tr('Ver todos los préstamos', 'See all loans'), menu: true, onPress: () => router.replace('/loans') },
      ]}
      inspector={wide ? <>{lend}{detail}</> : lend}>
      {!online ? <Note>{tr('Los préstamos se guardan en el ordenador: enciéndelo para verlos.', 'Loans are kept on the computer: turn it on to see them.')}</Note>
        : loans.isPending ? <Note>{tr('Cargando…', 'Loading…')}</Note>
        : loans.isError ? <Note error action={tr('Reintentar', 'Retry')} onAction={() => void loans.refetch()}>{tr('No se han podido consultar los préstamos.', 'Loans could not be loaded.')}</Note>
        : !rows.length ? (
          <EmptyState title={loan ? tr('Este préstamo ya no está', 'This loan is no longer here') : item ? tr('Este objeto no se ha prestado', 'This item has not been lent') : tr('No hay nada prestado', 'Nothing is on loan')}
            subtitle={loan || item ? undefined : tr('Apunta qué dejas, a quién y para cuándo, y sabrás dónde está.', 'Note what you lend, to whom and until when, and you will know where it is.')} />
        ) : <>
          {open.map(row)}
          {back.length ? <ListTitle>{tr('Devueltos', 'Returned')}</ListTitle> : null}
          {back.map(row)}
        </>}
      <PhoneDetail title={picked?.item_name ?? ''} open={!!chosen && !!picked} onClose={() => setChosen(null)}>{detail}</PhoneDetail>
      <ItemPicker title={tr('¿Qué vas a prestar?', 'What are you lending?')} visible={picking} onClose={() => setPicking(false)} onPick={(id) => router.push({ pathname: '/loans', params: { item: id } })} />
    </Page>
  );
}

function LendForm({ item, available }: { item: string; available: number }) {
  const client = useQueryClient();
  const [borrower, setBorrower] = useState('');
  const [contact, setContact] = useState<Contact | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [due, setDue] = useState('');
  const [loanId, setLoanId] = useState(newId);
  const contacts = useMutation({ mutationFn: () => uiCall<{ ok: boolean; contacts: Contact[] }>('home_loan_contact', { query: borrower }) });
  const lend = useMutation({
    mutationFn: async () => {
      await flushLocal();
      return uiCall('home_loans', { action: 'lend', item, loan: loanId, borrower, contact: contact?.id, quantity, due });
    },
    onSuccess: () => {
      setBorrower(''); setContact(null); contacts.reset(); setQuantity(1); setDue(''); setLoanId(newId());
      return client.invalidateQueries({ queryKey: ['loans'] });
    },
  });
  if (available < 1) return <Block title={tr('Prestar', 'Lend')}><Note>{tr('No queda ninguno en casa.', 'There are none left at home.')}</Note></Block>;
  const valid = !!borrower.trim() && quantity >= 1 && quantity <= available && readDay(due) !== undefined;
  return (
    <Block title={tr('Prestar', 'Lend')} extra={tr(`${available} en casa`, `${available} at home`)}>
      <Field label={tr('A quién', 'To whom')}>
        <View style={styles.line}>
          <Input style={styles.grow} accessibilityLabel={tr('A quién', 'To whom')} value={borrower} onChangeText={(value) => { setBorrower(value); setContact(null); contacts.reset(); }} />
          {contact ? null : <Button label={tr('Buscar contacto', 'Find contact')} variant="ghost" disabled={!borrower.trim() || contacts.isPending} onPress={() => contacts.mutate()} />}
        </View>
      </Field>
      {contact ? <FamilyRef value={contact.uri} style={styles.link} /> : null}
      {contacts.isError || contacts.data?.ok === false ? <Text style={styles.error}>{tr('No se ha podido consultar Contactos.', 'Contacts could not be loaded.')}</Text> : null}
      {contacts.data?.ok && !contacts.data.contacts.length ? <Text style={styles.dim}>{tr('Ningún contacto con ese nombre.', 'No contact with that name.')}</Text> : null}
      {contacts.data?.contacts.map((x) => <NavRow key={x.id} icon="person-outline" title={x.name} onPress={() => { setBorrower(x.name); setContact(x); contacts.reset(); }} />)}
      <View style={styles.line}>
        {available > 1 ? <Field label={tr('Unidades', 'Units')}><Stepper label={tr('Unidades', 'Units')} value={quantity} onChange={(n) => setQuantity(Math.min(n, available))} /></Field> : null}
        <View style={styles.grow}><Field label={tr('Hasta', 'Until')} error={readDay(due) === undefined ? tr('Escríbela como 2027-01-31', 'Write it as 2027-01-31') : null}>
          <Input accessibilityLabel={tr('Hasta', 'Until')} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')} value={due} onChangeText={setDue} />
        </Field></View>
      </View>
      <Button label={tr('Apuntar préstamo', 'Record loan')} disabled={!valid || lend.isPending} onPress={() => lend.mutate()} />
      {lend.isError ? <Text accessibilityRole="alert" style={styles.error}>{tr('No se ha podido guardar. Comprueba las unidades y la fecha.', 'It could not be saved. Check the units and the date.')}</Text> : null}
    </Block>
  );
}

function LoanDetail({ loan, onOpen }: { loan: Loan; onOpen: () => void }) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['loans'] });
  const link = useMutation({ mutationFn: (action: 'publish' | 'close') => uiCall<{ ok: boolean; uri?: string }>('home_loan_contact', { action, loan: loan.id }), onSuccess: refresh });
  const [units, setUnits] = useState(loan.remaining);
  const [due, setDue] = useState<string | null>(null);
  const schedule = useMutation({
    mutationFn: (value: string) => uiCall('home_loans', { action: 'reschedule', loan: loan.id, due: value }),
    onSuccess: async () => { await refresh(); setDue(null); },
  });
  const giveBack = useMutation({
    mutationFn: async () => { await flushLocal(); return uiCall('home_loans', { action: 'return', loan: loan.id, quantity: units, operation: [loan.id, loan.remaining, units].join(':') }); },
    onSuccess: refresh,
  });
  const out = loan.remaining > 0;
  return (
    <Block title={loan.item_name}>
      <Datum label={tr('Lo tiene', 'Held by')}>{loan.borrower}</Datum>
      {loan.contact ? <Datum label={tr('Contacto', 'Contact')}><FamilyRef value={'hoard://people/person/' + encodeURIComponent(loan.contact)} style={styles.link} /></Datum> : null}
      <Datum label={tr('Unidades', 'Units')}>{out ? loan.remaining : tr('Todo devuelto', 'All returned')}</Datum>
      {loan.due ? <Datum label={tr('Hasta', 'Until')}>{`${formatDay(loan.due)}${out ? tr(', en la agenda familiar', ', in the family agenda') : ''}`}</Datum> : null}
      <Datum label={tr('Al volver, a', 'Goes back to')}>{place(loan.return_location)}</Datum>
      {loan.commitment_id ? <Datum label={tr('Compromiso', 'Commitment')}><FamilyRef value={'hoard://people/commitment/' + encodeURIComponent(loan.commitment_id)} style={styles.link} /></Datum> : null}
      {out ? (
        <View style={styles.line}>
          {loan.remaining > 1 ? <Stepper label={tr('Unidades devueltas', 'Units returned')} value={units} onChange={(n) => setUnits(Math.min(n, loan.remaining))} /> : null}
          <Button label={loan.remaining > 1 && units < loan.remaining ? tr(`Devolver ${units}`, `Return ${units}`) : tr('Ya me lo han devuelto', 'It is back')} icon="checkmark" disabled={giveBack.isPending || schedule.isPending} onPress={() => giveBack.mutate()} />
        </View>
      ) : null}
      {out && due !== null ? <>
        <Input accessibilityLabel={tr('Hasta', 'Until')} placeholder={tr('AAAA-MM-DD', 'YYYY-MM-DD')} value={due} onChangeText={setDue} />
        <View style={styles.line}>
          <Button label={tr('Guardar fecha', 'Save date')} disabled={schedule.isPending || readDay(due) === undefined} onPress={() => schedule.mutate(due)} />
          <Button label={tr('Cancelar', 'Cancel')} variant="ghost" disabled={schedule.isPending} onPress={() => { schedule.reset(); setDue(null); }} />
        </View>
      </> : null}
      <View style={styles.line}>
        {out && due === null ? <Button label={loan.due ? tr('Cambiar fecha', 'Change date') : tr('Poner fecha', 'Set a date')} variant="ghost" onPress={() => setDue(loan.due ?? '')} /> : null}
        {out && !loan.commitment_id ? <Button label={tr('Crear compromiso de devolución', 'Create return commitment')} variant="ghost" disabled={link.isPending} onPress={() => link.mutate('publish')} /> : null}
        {loan.commitment_id && !loan.commitment_closed && !out ? <Button label={tr('Cerrar compromiso', 'Close commitment')} variant="ghost" disabled={link.isPending} onPress={() => link.mutate('close')} /> : null}
        <Button label={tr('Abrir ficha', 'Open item')} variant="ghost" onPress={onOpen} />
      </View>
      {giveBack.isError ? <Text accessibilityRole="alert" style={styles.error}>{tr('No se ha podido guardar.', 'It could not be saved.')}</Text> : null}
      {schedule.isError ? <Text accessibilityRole="alert" style={styles.error}>{tr('No se ha podido guardar la fecha.', 'The date could not be saved.')}</Text> : null}
      {link.isError || link.data?.ok === false ? <Text accessibilityRole="alert" style={styles.error}>{tr('No se ha podido actualizar el compromiso.', 'The commitment could not be updated.')}</Text> : null}
    </Block>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: space(2), paddingTop: space(1) },
  grow: { flex: 1, minWidth: 120 },
  dim: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
  link: { color: colors.text, fontSize: type.f2 },
});
