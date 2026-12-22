import { usePathname, useRouter } from 'expo-router';
import React from 'react';
import { tr } from '../src/i18n';
import { Button, EmptyState } from '../src/ui/components';
import { Page } from '../src/ui/Page';

export default function NotFound() {
  const router = useRouter();
  const path = usePathname();
  return (
    <Page title={tr('Página no encontrada', 'Page not found')} back>
      <EmptyState title={path} subtitle={tr('Aquí no hay nada. Puede que la cosa se haya borrado o que el enlace esté incompleto.', 'There is nothing here. The thing may have been deleted or the link may be incomplete.')}>
        <Button label={tr('Ir a Casa', 'Go to Home')} variant="ghost" onPress={() => router.replace('/(tabs)')} />
      </EmptyState>
    </Page>
  );
}
