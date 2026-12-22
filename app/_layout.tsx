import { Stack, useRootNavigationState, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DataProvider } from '../src/db/provider';
import { hashToAddPath } from '../src/features/addPrefill';
import { ItemActionsProvider } from '../src/features/ItemActionsSheet';
import { colors, isDark } from '../src/theme';
import { tr } from '../src/i18n';
import { PageBar } from '../src/ui/Page';
import { Shell } from '../src/ui/Shell';
import { PromptProvider } from '../src/ui/PromptProvider';
import { SyncBanner } from '../src/ui/SyncBanner';
import { ToastProvider } from '../src/ui/ToastProvider';

/** Web: la dirección `#/add?name=…&source_ref=…` (la que abren los demás Hoards tras una compra) abre el alta con esos datos. */
function HashEntry() {
  const router = useRouter();
  const ready = useRootNavigationState()?.key;
  useEffect(() => {
    if (Platform.OS !== 'web' || !ready || typeof window === 'undefined') return;
    const open = () => {
      const path = hashToAddPath(window.location.hash);
      if (!path) return;
      window.history.replaceState(null, '', window.location.pathname + window.location.search); // al recargar no se vuelve a abrir
      router.push(path as never);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [ready, router]);
  return null;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <DataProvider>
          <ToastProvider>
            <PromptProvider>
              <ItemActionsProvider>
                <StatusBar style={isDark ? 'light' : 'dark'} />
                <SyncBanner />
                <HashEntry />
                <Shell>
                  <Stack screenOptions={{ contentStyle: { backgroundColor: colors.bg }, header: ({ options, back }) => (
                    <PageBar title={options.title ?? ''} back={!!back || undefined}>{options.headerRight?.({ canGoBack: !!back })}</PageBar>
                  ) }}>
                    <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                    <Stack.Screen name="room/[id]" options={{ headerShown: false }} />
                    <Stack.Screen name="container/[id]" options={{ headerShown: false }} />
                    <Stack.Screen name="item/[id]" options={{ headerShown: false }} />
                    <Stack.Screen name="+not-found" options={{ headerShown: false }} />
                    <Stack.Screen name="add" options={{ title: tr('Guardar un objeto', 'Add an item') }} />
                    <Stack.Screen name="scan" options={{ title: tr('Escanear una etiqueta', 'Scan a label') }} />
                    <Stack.Screen name="stock-locations" options={{ title: tr('Existencias por ubicación', 'Stock by location') }} />
                    <Stack.Screen name="stocktake" options={{ title: tr('Recontar existencias', 'Count stock') }} />
                    <Stack.Screen name="purchase-reconciliation" options={{ title: tr('Conciliar compra', 'Reconcile purchase') }} />
                    <Stack.Screen name="deliveries" options={{ title: tr('Recepciones', 'Deliveries') }} />
                    <Stack.Screen name="restock" options={{ title: tr('Reposición', 'Restock') }} />
                    <Stack.Screen name="loans" options={{ headerShown: false }} />
                    <Stack.Screen name="kits" options={{ title: tr('Kits y equipo', 'Kits and gear') }} />
                    <Stack.Screen name="warranties" options={{ title: tr('Garantías', 'Warranties') }} />
                  </Stack>
                </Shell>
              </ItemActionsProvider>
            </PromptProvider>
          </ToastProvider>
        </DataProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
