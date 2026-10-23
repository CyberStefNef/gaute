import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useRef, type ComponentRef } from 'react';
import { Platform, Pressable, View, type PressableProps } from 'react-native';
import MapPin from 'lucide-react-native/icons/map-pin';
import List from 'lucide-react-native/icons/list';
import CheckCheck from 'lucide-react-native/icons/check-check';
import { Text } from './ui/text';
import { useGaute } from '@/lib/gaute-context';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { TAB_PATHS, tabForPath, type AppTab } from '@/lib/navigation';
import { useStore } from '@/lib/store';
import { plannedBars } from '@/lib/tonight';

export function AppTabButton({
  tab,
  isFocused = false,
  onPress,
  onPressIn,
  ...props
}: PressableProps & { tab: AppTab; isFocused?: boolean; href?: string }) {
  const gaute = useGaute(),
    { colors } = useAppTheme(),
    { t } = useTranslation(),
    count = useStore((state) => (tab === 'tonight' ? plannedBars(state.plan).length : 0));
  const button = useRef<ComponentRef<typeof View>>(null);
  const Icon = tab === 'map' ? MapPin : tab === 'list' ? List : CheckCheck;
  const label = t(tab === 'map' ? 'Explore' : tab === 'list' ? 'Prices' : 'Tonight');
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
        gaute.requestPrepare();
      }}
      onLayout={() =>
        button.current?.measureInWindow((x, y, width, height) =>
          gaute.setTabRect(tab, { left: x, right: x + width, top: y, bottom: y + height }),
        )
      }
      onPress={onPress}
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

export function AppTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const navigation = useAppNavigation();
  return (
    <View
      className="w-full flex-row self-center border-t border-border bg-card"
      style={{
        paddingLeft: insets.left + 8,
        paddingRight: insets.right + 8,
        paddingTop: 4,
        paddingBottom: insets.bottom + 4,
        flexShrink: 0,
      }}
    >
      <View className="hidden flex-1 md:flex" />
      {state.routes.map((route, index) => {
        const tab = tabForPath('/' + route.name);
        if (!tab) return null;
        const isFocused = state.index === index;
        return (
          <AppTabButton
            key={route.key}
            tab={tab}
            href={TAB_PATHS[tab]}
            isFocused={isFocused}
            onPress={(press) => {
              if (Platform.OS === 'web') {
                const event = press as typeof press & {
                  metaKey?: boolean;
                  ctrlKey?: boolean;
                  shiftKey?: boolean;
                  altKey?: boolean;
                  button?: number;
                };
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  (event.button != null && event.button !== 0)
                )
                  return;
                press.preventDefault();
              }
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!event.defaultPrevented && !isFocused)
                navigation.selectTab(tab, () => navigateToTab(route.key));
            }}
            onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
          />
        );
      })}
      <View className="hidden flex-1 md:flex" />
    </View>
  );
}
