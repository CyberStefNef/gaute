import { View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { Switch } from './ui/switch';
import { Text } from './ui/text';

export function SettingToggle({
  label,
  checked,
  disabled,
  busy,
  onPress,
}: {
  label: string;
  checked?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View className="min-h-12 flex-row items-center justify-between gap-3 py-2">
      <Text className="min-w-0 flex-1 text-left">{label}</Text>
      {checked === undefined ? (
        <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
      ) : (
        <Switch
          checked={checked}
          accessibilityLabel={label}
          accessibilityState={{ checked, busy }}
          disabled={disabled || busy}
          onCheckedChange={onPress}
        />
      )}
    </View>
  );
}
