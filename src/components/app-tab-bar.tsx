import { useRef, useState, type ComponentRef } from 'react';
import { useGlobalSearchParams, usePathname, useRootNavigationState } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Platform, Pressable, View, type PressableProps } from 'react-native';
import MapPin from 'lucide-react-native/icons/map-pin';
import List from 'lucide-react-native/icons/list';
import CheckCheck from 'lucide-react-native/icons/check-check';
import Users from 'lucide-react-native/icons/users';
import { Text } from './ui/text';
import { useGaute } from '@/lib/gaute-context';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import {
  plainClick,
  primaryNavigationEntry,
  primaryNavigationSelection,
  sheetForPath,
  TAB_ORDER,
  TAB_PATHS,
  type AppTab,
} from '@/lib/navigation';
import { useSocial } from '@/lib/social-context';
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
  const Icon = { map: MapPin, list: List, tonight: CheckCheck, friends: Users }[tab];
  const label = t({ map: 'Explore', list: 'Prices', tonight: 'Tonight', friends: 'Friends' }[tab]);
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
        'min-h-14 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl py-1 md:flex-row md:gap-2 ' +
        (isFocused ? 'bg-secondary' : '')
      }
      style={{ maxWidth: 187 }}
    >
      <Icon size={20} color={isFocused ? colors.primary : colors.mutedForeground} />
      <Text
        numberOfLines={1}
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

/** Shared primary navigation stays present on normal detail/settings pages. */
export function AppPrimaryNavigation() {
  const path = usePathname(),
    params = useGlobalSearchParams<{ mode?: string }>();
  const insets = useSafeAreaInsets(),
    navigation = useAppNavigation(),
    { enabled } = useSocial();
  const { t } = useTranslation();
  const root = useRootNavigationState();
  const entry = primaryNavigationEntry(path, root?.routes[root.index ?? 0], params.mode);
  const [selection, setSelection] = useState(() =>
    primaryNavigationSelection(undefined, entry ?? { key: path, path, mode: params.mode }),
  );
  if (
    entry &&
    (selection.key !== entry.key || selection.path !== entry.path || selection.mode !== entry.mode)
  ) {
    setSelection(primaryNavigationSelection(selection, entry));
  }
  const selected = selection.selected;
  if (sheetForPath(path)) return null;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={t('Main navigation')}
      className="w-full shrink-0 flex-row justify-center border-t border-border bg-card"
      style={{
        paddingLeft: insets.left + 8,
        paddingRight: insets.right + 8,
        paddingTop: 4,
        paddingBottom: insets.bottom + 4,
      }}
    >
      {TAB_ORDER.filter((tab) => tab !== 'friends' || enabled).map((tab) => (
        <AppTabButton
          key={tab}
          tab={tab}
          href={TAB_PATHS[tab]}
          isFocused={selected === tab}
          onPress={(press) => {
            if (Platform.OS === 'web') {
              if (!plainClick(press as object)) return;
              press.preventDefault();
            }
            navigation.open(TAB_PATHS[tab], 'navigate');
          }}
        />
      ))}
    </View>
  );
}
