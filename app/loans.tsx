import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useData } from '../src/db/provider';
import { useSyncStatus } from '../src/db/useSync';
import { flushLocal, uiCall } from '../src/features/serverApi';
import { colors, fonts, space } from '../src/theme';
import { Button, Input } from '../src/ui/components';

type Loan = {
  id: string;
  item_id: string;
  item_name: string;
  borrower: string;
  remaining: number;
  due: string | null;
  return_location: string;
};
type LoanList = { loans: Loan[]; available: number | null; loaned: Record<string, number> };

const copy = {
  es: {
    title: 'Préstamos', home: 'Volver', borrower: 'Persona', units: 'Unidades', due: 'Devolución prevista (AAAA-MM-DD)',
    lend: 'Registrar préstamo', returned: 'Devuelto', back: 'Registrar devolución', editing: 'Unidades devueltas',
    empty: 'No hay préstamos abiertos.', itemEmpty: 'Este objeto aún no tiene préstamos.',
    loading: 'Cargando préstamos…', error: 'No se han podido consultar los préstamos.', retry: 'Reintentar',
    writeError: 'No se ha podido guardar. Comprueba las unidades y la fecha y vuelve a intentarlo.',
    offline: 'Abre HomeHoard en el ordenador para consultar o registrar préstamos.',
    available: 'Disponibles', outstanding: 'Por devolver', dueLabel: 'Hasta', destination: 'Guardar al volver',
  },
  en: {
    title: 'Loans', home: 'Back', borrower: 'Borrower', units: 'Units', due: 'Due date (YYYY-MM-DD)',
    lend: 'Record loan', returned: 'Returned', back: 'Record return', editing: 'Returned units',
    empty: 'There are no open loans.', itemEmpty: 'This item has no loans yet.',
    loading: 'Loading loans…', error: 'Loans could not be loaded.', retry: 'Retry',
    writeError: 'The change could not be saved. Check the units and date, then try again.',
    offline: 'Open HomeHoard on the computer to view or record loans.',
    available: 'Available', outstanding: 'Still on loan', dueLabel: 'Due', destination: 'Return to',
  },
};

export default function LoansScreen() {
  const { item } = useLocalSearchParams<{ item?: string }>();
  const router = useRouter();
  const data = useData();
  const client = useQueryClient();
  const online = useSyncStatus().mode === 'online';
  const lang = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es';
  const t = copy[lang];
  const [borrower, setBorrower] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [due, setDue] = useState('');
  const [loanId, setLoanId] = useState(newId);
  const itemQuery = useQuery({ queryKey: ['item', item], queryFn: () => data.getItem(item!), enabled: Boolean(item) });
  const loans = useQuery({
    queryKey: ['loans', item],
    enabled: online,
    queryFn: () => uiCall<LoanList>('home_loans', item ? { item, history: true } : {}),
  });
  const change = useMutation({
    mutationFn: async (args: Record<string, unknown>) => {
      await flushLocal();
      return uiCall('home_loans', args);
    },
    onSuccess: (_, args) => {
      if (args.action === 'lend') {
        setBorrower('');
        setQuantity('1');
        setDue('');
        setLoanId(newId());
      }
      return client.invalidateQueries({ queryKey: ['loans'] });
    },
  });
  const available = loans.data?.available;
  const count = Number(quantity);
  const validLoan = borrower.trim() && Number.isInteger(count) && count > 0 && available != null && count <= available;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Button label={t.home} variant="ghost" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
      <Text accessibilityRole="header" style={styles.title}>{t.title}</Text>
      {itemQuery.data ? <Text style={styles.name}>{itemQuery.data.name}</Text> : null}
      {!online ? <Text style={styles.dim}>{t.offline}</Text> : loans.isPending ? (
        <Text accessibilityLiveRegion="polite" style={styles.dim}>{t.loading}</Text>
      ) : loans.isError ? (
        <View style={styles.card}>
          <Text style={styles.error}>{t.error}</Text>
          <Button label={t.retry} onPress={() => void loans.refetch()} />
        </View>
      ) : (
        <>
          {item && available != null ? (
            <View style={styles.card}>
              <Text style={styles.name}>{t.available} · {available}</Text>
              {available > 0 ? (
                <>
                  <Input accessibilityLabel={t.borrower} placeholder={t.borrower} value={borrower} onChangeText={setBorrower} />
                  <Input accessibilityLabel={t.units} placeholder={t.units} value={quantity} onChangeText={setQuantity} keyboardType="number-pad" />
                  <Input accessibilityLabel={t.due} placeholder={t.due} value={due} onChangeText={setDue} />
                  <Button label={t.lend} disabled={!validLoan || change.isPending} onPress={() => change.mutate({ action: 'lend', item, loan: loanId, borrower, quantity: count, due })} />
                </>
              ) : null}
            </View>
          ) : null}
          {change.isError ? <Text accessibilityRole="alert" style={styles.error}>{t.writeError}</Text> : null}
          {!loans.data.loans.length ? <Text style={styles.dim}>{item ? t.itemEmpty : t.empty}</Text> : null}
          {loans.data.loans.map((loan) => (
            <LoanRow
              key={loan.id + ':' + loan.remaining} loan={loan} text={t} busy={change.isPending}
              open={() => router.push({ pathname: '/item/[id]', params: { id: loan.item_id } })}
              onReturn={(units) => change.mutate({ action: 'return', loan: loan.id, quantity: units, operation: [loan.id, loan.remaining, units].join(':') })}
            />
          ))}
        </>
      )}
    </ScrollView>
  );
}

function LoanRow({ loan, text, busy, open, onReturn }: {
  loan: Loan; text: typeof copy.es; busy: boolean; open: () => void; onReturn: (quantity: number) => void;
}) {
  const [quantity, setQuantity] = useState(String(loan.remaining));
  const units = Number(quantity);
  const valid = Number.isInteger(units) && units > 0 && units <= loan.remaining;
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="link" onPress={open}><Text style={styles.link}>{loan.item_name}</Text></Pressable>
      <Text style={styles.name}>{loan.borrower}</Text>
      <Text style={styles.dim}>{loan.remaining ? text.outstanding + ' · ' + loan.remaining : text.returned}</Text>
      {loan.due ? <Text style={styles.dim}>{text.dueLabel} · {loan.due}</Text> : null}
      {loan.return_location ? <Text style={styles.dim}>{text.destination} · {loan.return_location}</Text> : null}
      {loan.remaining > 0 ? (
        <>
          <Input accessibilityLabel={text.editing} value={quantity} onChangeText={setQuantity} keyboardType="number-pad" />
          <Button label={text.back} variant="ghost" disabled={!valid || busy} onPress={() => onReturn(units)} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 720, padding: space(5), gap: space(4), paddingBottom: space(20) },
  title: { color: colors.text, fontSize: 28, fontFamily: fonts.serif, fontWeight: '700' },
  name: { color: colors.text, fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: colors.surface, padding: space(4), gap: space(3) },
  dim: { color: colors.textDim },
  error: { color: colors.danger },
  link: { color: colors.accent, fontSize: 16, fontWeight: '700' },
});
