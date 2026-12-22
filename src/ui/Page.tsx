// Una pantalla: su barra (título, buscador y botones), el contenido y, si lo tiene, el panel de detalle. En el teléfono el panel
// va debajo del contenido y los botones que no caben, en «⋯».
import { Ionicons } from './Icon';
import { useRouter } from 'expo-router';
import React, { createContext, useContext } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { tr } from '../i18n';
import { colors, size, space, type, useWide, web } from '../theme';
import { Button, IconButton, Inset } from './components';
import { Dialog } from './Dialog';
import { MoreMenu } from './Menu';

export interface Tool { label: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; primary?: boolean; menu?: boolean; danger?: boolean; disabled?: boolean }
export const ShellContext = createContext<{ openMenu: () => void }>({ openMenu: () => {} });

export function Tools({ items }: { items: (Tool | null | false | undefined)[] }) {
  const wide = useWide();
  const all = items.filter((x) => x !== false && x !== undefined) as (Tool | null)[];
  const shown = all.filter((x): x is Tool => !!x && (!!x.primary || (wide && !x.menu)));
  return (
    <>
      {shown.map((x) => <Button key={x.label} label={x.label} icon={x.icon} variant={x.primary ? 'primary' : x.danger ? 'danger' : 'ghost'} onPress={x.onPress} disabled={x.disabled} />)}
      <MoreMenu label={tr('Más', 'More')} items={all.filter((x) => !x || !shown.includes(x))} />
    </>
  );
}

export function PageBar({ title, count, back, tools, search, children }: {
  title: string; count?: string | number | null; back?: boolean | (() => void); tools?: (Tool | null | false | undefined)[]; search?: React.ReactNode; children?: React.ReactNode;
}) {
  const wide = useWide();
  const router = useRouter();
  const { openMenu } = useContext(ShellContext);
  const goBack = typeof back === 'function' ? back : () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));
  return (
    <View style={styles.bar}>
      <View style={styles.line}>
        {back ? <IconButton icon="chevron-back" label={tr('Volver', 'Back')} onPress={goBack} /> : wide ? null : <IconButton icon="menu" label={tr('Menú', 'Menu')} onPress={openMenu} />}
        <View style={styles.titles}>
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">{title}</Text>
          {count !== undefined && count !== null && count !== '' && (wide || String(count).length < 14) ? <Text style={styles.count} numberOfLines={1}>{count}</Text> : null}
        </View>
        {wide ? search : null}
        <View style={{ flex: 1 }} />
        {children}
        {tools ? <Tools items={tools} /> : null}
      </View>
      {!wide && search ? <View style={styles.second}>{search}</View> : null}
    </View>
  );
}

export function Page({ title, count, back, tools, search, inspector, children, scroll = true, above, scrollRef }: {
  title: string; count?: string | number | null; back?: boolean | (() => void); tools?: (Tool | null | false | undefined)[]; search?: React.ReactNode;
  inspector?: React.ReactNode; children: React.ReactNode; scroll?: boolean; above?: React.ReactNode; scrollRef?: React.Ref<ScrollView>;
}) {
  const wide = useWide();
  const body = scroll
    ? <ScrollView ref={scrollRef} style={styles.fill} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">{above}{children}{!wide && inspector ? <View style={styles.under}>{inspector}</View> : null}</ScrollView>
    : <View style={styles.fill}>{above}{children}</View>;
  return (
    <View style={styles.page}>
      <View style={styles.center}>
        <PageBar title={title} count={count} back={back} tools={tools} search={search} />
        {body}
      </View>
      {wide && inspector ? <ScrollView style={styles.inspector} {...({ dataSet: { lookPanel: '' } } as object)}>{inspector}</ScrollView> : null}
    </View>
  );
}

/** Un bloque del panel de detalle. */
export function Block({ title, extra, children }: { title?: string; extra?: React.ReactNode; children?: React.ReactNode }) {
  const bare = useContext(InPhoneDetail);
  if (bare) return <View style={{ gap: space(2) }}>{children}</View>;
  return (
    <Inset.Provider value><View style={styles.block}>
      {title ? <View style={styles.blockHead}><Text style={styles.blockTitle} accessibilityRole="header">{title}</Text>{typeof extra === 'string' ? <Text style={styles.count}>{extra}</Text> : extra}</View> : null}
      {children}
    </View></Inset.Provider>
  );
}

/** Un dato con su nombre. */
export function Datum({ label, children, mark }: { label: string; children?: React.ReactNode; mark?: object }) {
  if (children === null || children === undefined || children === '' || children === false) return null;
  return (
    <View style={styles.datum} {...mark}>
      <Text style={styles.datumLabel}>{label}</Text>
      {typeof children === 'string' || typeof children === 'number' ? <Text style={styles.datumText} selectable>{children}</Text> : <View style={{ flex: 1, minWidth: 0 }}>{children}</View>}
    </View>
  );
}

/** Título de una tabla de filas. */
export function ListTitle({ children, extra }: { children: string; extra?: React.ReactNode }) {
  return <View style={styles.listTitle}><Text style={styles.listText} accessibilityRole="header">{children}</Text>{typeof extra === 'string' ? <Text style={styles.count}>{extra}</Text> : extra}</View>;
}
/** Lo que no es una tabla: formularios y avisos, con margen y sin estirarse. */
export const Pad = ({ children }: { children: React.ReactNode }) => <Inset.Provider value><View style={styles.pad}>{children}</View></Inset.Provider>;
/** Una línea de estado o de error, con su botón si se puede hacer algo. */
export function Note({ children, error, action, onAction }: { children: React.ReactNode; error?: boolean; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.note}>
      <Text style={[styles.dim, error && { color: colors.danger }]} accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion={error ? undefined : 'polite'}>{children}</Text>
      {action && onAction ? <Button small variant="ghost" label={action} onPress={onAction} /> : null}
    </View>
  );
}
const InPhoneDetail = createContext(false);
/** El detalle de lo elegido: en el ordenador va en el panel (esto no pinta nada); en el teléfono, en una ventana. */
export function PhoneDetail({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: React.ReactNode }) {
  return useWide() ? null : <Dialog title={title} visible={open} onClose={onClose}><InPhoneDetail.Provider value>{children}</InPhoneDetail.Provider></Dialog>;
}
export const Dim = ({ children }: { children: React.ReactNode }) => <Text style={styles.dim}>{children}</Text>;

const styles = StyleSheet.create({
  page: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  center: { flex: 1, minWidth: 0 },
  fill: { flex: 1 },
  scroll: { paddingBottom: space(20) },
  bar: { borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.bg },
  line: { flexDirection: 'row', alignItems: 'center', gap: space(2), minHeight: 42, paddingHorizontal: space(3), paddingVertical: 5 },
  second: { paddingHorizontal: space(3), paddingBottom: space(2) },
  titles: { flexDirection: 'row', alignItems: 'baseline', gap: space(2), flexShrink: 1, minWidth: 60 },
  title: { color: colors.text, fontSize: type.f3, fontWeight: '600', flexShrink: 1 },
  count: { color: colors.textDim, fontSize: type.f1 },
  inspector: { width: 344, flexGrow: 0, flexShrink: 0, backgroundColor: colors.surface, borderLeftWidth: 1, borderLeftColor: colors.line, ...web({ backgroundImage: 'none' }) },
  under: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: space(4) },
  block: { padding: space(3), borderBottomWidth: 1, borderBottomColor: colors.line, gap: space(1.5) },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space(2), minHeight: 22 },
  blockTitle: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  datum: { flexDirection: 'row', gap: space(2), minHeight: 25, alignItems: 'baseline', paddingVertical: 3 },
  datumLabel: { width: 96, color: colors.textDim, fontSize: type.f2 },
  datumText: { flex: 1, color: colors.text, fontSize: type.f2 },
  listTitle: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', minHeight: 34, paddingHorizontal: space(3), paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: colors.border },
  listText: { color: colors.textDim, fontSize: type.f1 },
  dim: { color: colors.textDim, fontSize: type.f2, lineHeight: 19 },
  pad: { padding: space(3), gap: space(3), width: '100%', maxWidth: 720 },
  note: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2), paddingHorizontal: space(3), paddingVertical: space(2.5) },
});
