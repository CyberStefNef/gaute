import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from './ui/text';

export function SettingsSection({
  title,
  children,
  separated = true,
}: {
  title?: string;
  children: ReactNode;
  separated?: boolean;
}) {
  return (
    <View className={separated ? 'border-border gap-3 border-b py-5' : 'gap-3 py-3'}>
      {title ? (
        <Text accessibilityRole="header" className="font-semibold">
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}
