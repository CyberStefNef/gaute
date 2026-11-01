import type { ComponentProps } from 'react';
import { View } from 'react-native';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function ActionRow({
  title,
  subtitle,
  unread,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & {
  title: string;
  subtitle?: string;
  unread?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <Button
      variant="ghost"
      {...props}
      className="h-auto min-h-14 justify-between rounded-none border-b border-border px-0 py-3"
    >
      <View className="min-w-0 flex-1 gap-1">
        <Text className={unread ? 'text-left font-bold' : 'text-left font-medium'}>{title}</Text>
        {subtitle ? (
          <Text className="text-left text-sm text-muted-foreground">{subtitle}</Text>
        ) : null}
      </View>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Button>
  );
}
