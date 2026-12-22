import { Tabs } from 'expo-router';
import React from 'react';

/** Las secciones de diario se quedan montadas; el menú lo pone el armazón (src/ui/Shell.tsx). */
export default function TabsLayout() {
  return (
    <Tabs tabBar={() => null} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" /><Tabs.Screen name="plan" /><Tabs.Screen name="search" /><Tabs.Screen name="maintenance" /><Tabs.Screen name="settings" />
    </Tabs>
  );
}
