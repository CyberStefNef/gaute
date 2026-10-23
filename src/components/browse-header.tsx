import React from 'react';
import { View, Image, ActivityIndicator, type ViewInstance } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import Search from 'lucide-react-native/icons/search';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import X from 'lucide-react-native/icons/x';
import CircleUserRound from 'lucide-react-native/icons/circle-user-round';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NotificationButton } from './notification-button';
import { useStore } from '@/lib/store';
import { useBrowse } from '@/lib/browse-context';
import { useCatalogueStatus } from '@/lib/catalogue-provider';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useGaute } from '@/lib/gaute-context';
import { needsSyncNotice } from '@/lib/copy';
import type { AppTab } from '@/lib/navigation';
export const BrowseHeader = React.memo(function BrowseHeader({ tab }: { tab: AppTab }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const gaute = useGaute();
  const accountButton = React.useRef<ViewInstance>(null);
  const filterCount = useBrowse((state) => (tab === 'tonight' ? 0 : state.filterCount));
  const {
    readonly,
    sharedError,
    message: storageMessage,
  } = useStore(
    useShallow((state) => ({
      readonly: state.readonly,
      sharedError: state.sharedError,
      message: state.message,
    })),
  );
  const { message: catalogueMessage } = useCatalogueStatus();
  const message = storageMessage || catalogueMessage;
  return (
    <View className="z-10 border-b border-border bg-card">
      <View className="w-full max-w-6xl self-center px-2 py-2">
        <View className="flex-row items-center gap-1">
          <Image
            source={require('../../assets/icon.png')}
            accessibilityLabel="Gaute"
            style={{
              width: 32,
              height: 32,
              borderRadius: 9,
              marginHorizontal: 4,
            }}
          />
          {tab === 'tonight' ? (
            <Text className="flex-1 px-2 text-lg font-bold">{t('Tonight')}</Text>
          ) : (
            <BrowseSearch />
          )}
          {tab !== 'tonight' && (
            <Button
              variant={filterCount ? 'secondary' : 'ghost'}
              size="icon"
              accessibilityLabel={t('Filters%{v0}', { v0: filterCount ? t(', active') : '' })}
              onPressIn={navigation.prepare}
              onPress={() => navigation.open('/filters')}
            >
              <SlidersHorizontal size={20} color={colors.primary} />
              {filterCount > 0 && (
                <View className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary" />
              )}
            </Button>
          )}
          <NotificationButton />
          <Button
            ref={accountButton}
            variant="ghost"
            size="icon"
            accessibilityLabel={t('Account')}
            onLayout={() =>
              accountButton.current?.measureInWindow((x, y, width, height) => {
                gaute.accountIcon = { x: x + width / 2, y: y + height / 2 };
              })
            }
            onPressIn={navigation.prepare}
            onPress={() => {
              navigation.open('/account');
            }}
          >
            <CircleUserRound size={22} color={colors.primary} />
          </Button>
        </View>
        {tab !== 'tonight' && readonly && (
          <Button
            variant="ghost"
            size="sm"
            onPress={() => {
              navigation.open({ pathname: '/tonight', params: { section: 'people' } }, 'navigate');
            }}
          >
            <Text>{t('Viewing a shared plan · Switch to your plan in People')}</Text>
          </Button>
        )}
        {tab !== 'tonight' && !!sharedError && (
          <Text accessibilityRole="alert" className="px-2 text-xs text-destructive">
            {t(sharedError)}
          </Text>
        )}
        {needsSyncNotice(message) && (
          <Text
            accessibilityLiveRegion="polite"
            className="mt-2 px-2 text-xs leading-5 text-muted-foreground"
          >
            {t(message)}
          </Text>
        )}
      </View>
    </View>
  );
});
function BrowseSearch() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const {
    query,
    setQuery,
    searchFocused,
    setSearchFocused,
    resultsUpdating,
    interactWithMap,
    dismissSelection,
    selectTab,
  } = useBrowse(
    useShallow((state) => ({
      query: state.query,
      setQuery: state.setQuery,
      searchFocused: state.searchFocused,
      setSearchFocused: state.setSearchFocused,
      resultsUpdating: state.resultsUpdating,
      interactWithMap: state.interactWithMap,
      dismissSelection: state.dismissSelection,
      selectTab: state.selectTab,
    })),
  );
  return (
    <View
      className={`min-w-0 flex-1 flex-row items-center rounded-xl border bg-background pl-3 web:focus-within:border-ring web:focus-within:ring-2 web:focus-within:ring-ring/30 ${searchFocused ? 'border-ring' : 'border-input'}`}
    >
      <Search size={17} color={colors.mutedForeground} />
      {resultsUpdating && (
        <ActivityIndicator
          size="small"
          accessibilityLabel={t('Loading prices')}
          color={colors.primary}
        />
      )}
      <Input
        accessibilityLabel={t('Search bars')}
        placeholder={t('Search bars')}
        value={query}
        onChangeText={(value) => {
          interactWithMap();
          setQuery(value);
          dismissSelection();
        }}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        underlineColorAndroid="transparent"
        onFocus={() => {
          interactWithMap();
          setSearchFocused(true);
        }}
        onBlur={() => setSearchFocused(false)}
        onSubmitEditing={() => selectTab('list')}
        className="h-11 w-0 min-w-0 flex-1 rounded-none border-0 bg-transparent dark:bg-transparent px-2 py-2 shadow-none focus-visible:border-transparent focus-visible:ring-0"
      />
      {!!query && (
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t('Clear search')}
          onPress={() => setQuery('')}
        >
          <X size={17} color={colors.mutedForeground} />
        </Button>
      )}
    </View>
  );
}
