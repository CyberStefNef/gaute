import { useRef, type ComponentRef } from 'react';
import { Pressable, View, type PressableProps } from 'react-native';
import MapPin from 'lucide-react-native/icons/map-pin';
import List from 'lucide-react-native/icons/list';
import CheckCheck from 'lucide-react-native/icons/check-check';
import { Text } from './ui/text';
import { useGaute } from '@/lib/gaute-context';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import type { AppTab } from '@/lib/navigation';
import { useStore } from '@/lib/store';
import { plannedBars } from '@/lib/tonight';

export function AppTabButton({
  tab,
  isFocused = false,
  onPress,
  onPressIn,
  ...props
}: PressableProps & { tab: AppTab; isFocused?: boolean }) {
  const gaute = useGaute(),
    navigation = useAppNavigation(),
    { colors } = useAppTheme(),
    { t } = useTranslation(),
    { plan } = useStore();
  const button = useRef<ComponentRef<typeof View>>(null);
  const Icon = tab === 'map' ? MapPin : tab === 'list' ? List : CheckCheck;
  const label = t(tab === 'map' ? 'Explore' : tab === 'list' ? 'Prices' : 'Tonight');
  const count = plannedBars(plan).length;
  return (
    <Pressable
      {...props}
      ref={button}
      accessibilityRole="tab"
      accessibilityLabel={label + (tab === 'tonight' ? ' ' + t('barCount', { count }) : '')}
      aria-selected={isFocused}
      accessibilityState={{ selected: isFocused }}
      onPressIn={(event) => {
        onPressIn?.(event);
        navigation.prepare();
      }}
      onLayout={() =>
        button.current?.measureInWindow((x, y, width, height) =>
          gaute.setTabRect(tab, { left: x, right: x + width, top: y, bottom: y + height }),
        )
      }
      onPress={(event) => {
        if (isFocused) onPress?.(event);
        else navigation.selectTab(tab, () => onPress?.(event));
      }}
      className={
        'min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-xl ' +
        (isFocused ? 'bg-secondary' : '')
      }
      style={{ maxWidth: 187 }}
    >
      <Icon size={20} color={isFocused ? colors.primary : colors.mutedForeground} />
      <Text
        className={
          'text-xs ' + (isFocused ? 'font-semibold text-primary' : 'text-muted-foreground')
        }
      >
        {label}
        {tab === 'tonight' && count ? ' · ' + count : ''}
      </Text>
    </Pressable>
  );
}
