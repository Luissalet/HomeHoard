import React, { createContext, useContext, useRef, useState } from 'react';
import { View } from 'react-native';
import { tr } from '../i18n';
import { space } from '../theme';
import { Button, Input } from './components';
import { Dialog } from './Dialog';

interface PromptOptions {
  title: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
}

type Resolver = (value: string | null) => void;

const PromptContext = createContext<((opts: PromptOptions) => Promise<string | null>) | null>(null);

/** Pide un texto al usuario mediante un modal. Multiplataforma (móvil + web). */
export const usePrompt = () => {
  const ctx = useContext(PromptContext);
  if (!ctx) throw new Error('usePrompt() debe usarse dentro de <PromptProvider>');
  return ctx;
};

export function PromptProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [opts, setOpts] = useState<PromptOptions>({ title: '' });
  const [value, setValue] = useState('');
  const resolver = useRef<Resolver | null>(null);

  const prompt = (o: PromptOptions) =>
    new Promise<string | null>((resolve) => {
      setOpts(o);
      setValue(o.initialValue ?? '');
      resolver.current = resolve;
      setVisible(true);
    });

  const close = (result: string | null) => {
    setVisible(false);
    resolver.current?.(result);
    resolver.current = null;
  };

  return (
    <PromptContext.Provider value={prompt}>
      {children}
      <Dialog visible={visible} title={opts.title} onClose={() => close(null)} width={380}>
        <Input value={value} onChangeText={setValue} placeholder={opts.placeholder} accessibilityLabel={opts.title} autoFocus onSubmitEditing={() => value.trim() && close(value.trim())} returnKeyType="done" />
        <View style={{ flexDirection: 'row', gap: space(2) }}>
          <Button label={opts.confirmLabel ?? tr('Guardar', 'Save')} disabled={!value.trim()} onPress={() => close(value.trim())} />
          <Button label={tr('Cancelar', 'Cancel')} variant="ghost" onPress={() => close(null)} />
        </View>
      </Dialog>
    </PromptContext.Provider>
  );
}
