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
    <View className={separated ? 'gap-1 border-b border-border py-3' : 'gap-1 py-3'}>
      {title ? (
        <Text
          accessibilityRole="header"
          className="mb-1 text-sm font-semibold text-muted-foreground"
        >
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}
