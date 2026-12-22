// Una ventana: centrada en el ordenador, desde abajo en el teléfono.
import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { tr } from '../i18n';
import { colors, space, type, useWide, web } from '../theme';
import { IconButton, Inset } from './components';

export function Dialog({ title, visible, onClose, children, left, width = 460, scroll = true }: {
  title: string; visible: boolean; onClose: () => void; children: React.ReactNode; left?: React.ReactNode; width?: number; scroll?: boolean;
}) {
  const wide = useWide();
  return (
    <Modal visible={visible} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={onClose}>
      <View style={[styles.back, wide && styles.backWide]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={tr('Cerrar', 'Close')} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={wide ? { width, maxWidth: '94%', maxHeight: '88%' } : { maxHeight: '90%' }}>
          <View style={[styles.box, wide && styles.boxWide]}>
            <View style={styles.head}>{left}<Text style={styles.title} accessibilityRole="header" numberOfLines={2}>{title}</Text><IconButton icon="close" label={tr('Cerrar', 'Close')} onPress={onClose} /></View>
            <Inset.Provider value>{scroll ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>{children}</ScrollView> : <View style={styles.body}>{children}</View>}</Inset.Provider>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(10,10,10,0.42)', justifyContent: 'flex-end' },
  backWide: { justifyContent: 'center', alignItems: 'center' },
  box: { backgroundColor: colors.surface, borderTopLeftRadius: 11, borderTopRightRadius: 11, flexShrink: 1, overflow: 'hidden' },
  boxWide: { borderRadius: 11, ...web({ boxShadow: 'var(--hoard-s3, 0 12px 34px rgba(0,0,0,.45)), 0 0 0 1px var(--hoard-borde)' }) },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingLeft: space(4), paddingRight: space(2), paddingTop: space(2) },
  title: { flex: 1, color: colors.text, fontSize: type.f3, fontWeight: '600' },
  body: { padding: space(4), paddingTop: space(2), gap: space(3) },
});
