import React from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import type { ErrorBoundaryProps } from 'expo-router';

// This boundary also covers provider failures, so it cannot depend on them.
export function AppErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        padding: 24,
        gap: 16,
        backgroundColor: '#FFF5D6',
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ fontSize: 24, fontWeight: '700', color: '#6A0DAD' }}
      >
        Gaute could not open this screen
      </Text>
      <Text style={{ fontSize: 16, color: '#35243F' }}>
        Your saved plan is still on this device. Try opening the screen again.
      </Text>
      <Text selectable style={{ fontSize: 14, color: '#35243F' }}>
        {error.message}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        style={{
          minHeight: 48,
          justifyContent: 'center',
          alignItems: 'center',
          borderRadius: 12,
          backgroundColor: '#6A0DAD',
        }}
      >
        <Text style={{ fontSize: 16, fontWeight: '600', color: 'white' }}>Try again</Text>
      </Pressable>
    </ScrollView>
  );
}
