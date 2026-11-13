import React from 'react';
import { useFocusEffect } from 'expo-router';
import {
  View,
  ActivityIndicator,
  Keyboard,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import Search from 'lucide-react-native/icons/search';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import X from 'lucide-react-native/icons/x';
import { AppHeader, AccountButton } from './app-header';
import { SocialGhost } from './social-ghost';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { InboxButton } from './inbox-button';
import { useStore } from '@/lib/store';
import { useBrowse } from '@/lib/browse-context';
import { useCatalogueStatus } from '@/lib/catalogue-provider';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { needsSyncNotice } from '@/lib/copy';
import type { AppTab } from '@/lib/navigation';
import { useTourTarget } from './use-tour-target';
export const BrowseHeader = React.memo(function BrowseHeader({
  tab,
}: {
  tab: Extract<AppTab, 'map' | 'list' | 'tonight'>;
}) {
  const { t } = useTranslation();
  const searchFocused = useBrowse((state) => tab !== 'tonight' && state.searchFocused);
  const setSearchFocused = useBrowse((state) => state.setSearchFocused);
  useFocusEffect(React.useCallback(() => () => setSearchFocused(false), [setSearchFocused]));
  const { width, fontScale } = useWindowDimensions();
  // Narrow screens fold search into an icon; Filters then needs its own header slot.
  const narrow = width < 360 * fontScale;
  const storageMessage = useStore((state) => state.message);
  const { message: catalogueMessage } = useCatalogueStatus();
  const message = storageMessage || catalogueMessage;
  return (
    <>
      <AppHeader
        action={
          searchFocused ? (
            <Button
              variant="ghost"
              size="sm"
              className="bg-transparent px-1"
              accessibilityLabel={t('Close search')}
              onPress={() => {
                Keyboard.dismiss();
                setSearchFocused(false);
              }}
            >
              <Text className="text-primary">{t('Cancel')}</Text>
            </Button>
          ) : (
            <>
              {tab !== 'tonight' && narrow && <FiltersButton />}
              <InboxButton />
              <SocialGhost />
              <AccountButton />
            </>
          )
        }
      >
        {tab === 'tonight' ? (
          <Text accessibilityRole="header" className="min-w-0 flex-1 px-1 text-xl font-semibold">
            {t('Tonight')}
          </Text>
        ) : (
          <BrowseSearch />
        )}
      </AppHeader>
      {needsSyncNotice(message) && (
        <View className="w-full max-w-[760px] self-center px-4">
          <Text
            accessibilityLiveRegion="polite"
            className="mt-2 px-2 text-xs leading-5 text-muted-foreground"
          >
            {t(message)}
          </Text>
        </View>
      )}
    </>
  );
});
/** Opens Filters; a dot marks active filters. */
function FiltersButton({ inField = false }: { inField?: boolean }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const filterCount = useBrowse((state) => state.filterCount);
  return (
    <Button
      variant={filterCount && !inField ? 'secondary' : 'ghost'}
      size="icon"
      className={inField ? 'h-10 w-10 rounded-md' : undefined}
      accessibilityLabel={t('Filters%{v0}', {
        v0: filterCount ? t(', active') : '',
      })}
      onPressIn={navigation.prepare}
      onPress={() => navigation.open('/filters')}
    >
      <SlidersHorizontal
        size={inField ? 18 : 20}
        color={filterCount ? colors.primary : colors.mutedForeground}
      />
      {filterCount > 0 && (
        <View className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" />
      )}
    </Button>
  );
}

function BrowseSearch() {
  const { width, fontScale } = useWindowDimensions();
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
  const search = React.useRef<ViewInstance>(null);
  useTourTarget('search', search);
  if (width < 360 * fontScale && !searchFocused)
    return (
      <View ref={search} collapsable={false} className="min-w-0 flex-1">
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={t('Search bars')}
          onPress={() => {
            interactWithMap();
            setSearchFocused(true);
          }}
        >
          <Search size={22} color={query ? colors.primary : colors.mutedForeground} />
        </Button>
      </View>
    );
  return (
    <View
      ref={search}
      collapsable={false}
      className={`h-11 min-w-0 flex-1 flex-row items-center rounded-lg border bg-background pl-3 web:focus-within:border-ring web:focus-within:ring-2 web:focus-within:ring-ring/30 ${searchFocused ? 'border-ring' : 'border-input'}`}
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
        autoFocus={searchFocused}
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
        onSubmitEditing={() => {
          selectTab('list');
          Keyboard.dismiss();
          setSearchFocused(false);
        }}
        className="h-full w-0 min-w-0 flex-1 rounded-none border-0 bg-transparent dark:bg-transparent px-2 py-2 shadow-none focus-visible:border-transparent focus-visible:ring-0"
      />
      {!!query && (
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10"
          accessibilityLabel={t('Clear search')}
          onPress={() => setQuery('')}
        >
          <X size={17} color={colors.mutedForeground} />
        </Button>
      )}
      {/* Filters belong to the search, and inside it they leave the field room to type. */}
      {!searchFocused && (
        <>
          <View className="h-5 w-px bg-border" />
          <FiltersButton inField />
        </>
      )}
    </View>
  );
}
