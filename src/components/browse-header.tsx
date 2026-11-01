import React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import Search from 'lucide-react-native/icons/search';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import X from 'lucide-react-native/icons/x';
import { AppHeader, AccountButton } from './app-header';
import { GroupButton } from './group-button';
import { SocialGhost } from './social-ghost';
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
import { needsSyncNotice } from '@/lib/copy';
import type { AppTab } from '@/lib/navigation';
export const BrowseHeader = React.memo(function BrowseHeader({
  tab,
}: {
  tab: Exclude<AppTab, 'friends'>;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const filterCount = useBrowse((state) => (tab === 'tonight' ? 0 : state.filterCount));
  const storageMessage = useStore((state) => state.message);
  const { message: catalogueMessage } = useCatalogueStatus();
  const message = storageMessage || catalogueMessage;
  return (
    <>
      <AppHeader
        action={
          <>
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
            {tab === 'tonight' && <GroupButton />}
            {tab === 'tonight' && <SocialGhost />}
            {tab !== 'tonight' && <NotificationButton />}
            <AccountButton />
          </>
        }
      >
        {tab === 'tonight' ? (
          <Text accessibilityRole="header" className="min-w-0 flex-1 px-1 text-lg font-semibold">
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
      className={`h-11 min-w-0 flex-1 flex-row items-center rounded-xl border bg-background pl-3 web:focus-within:border-ring web:focus-within:ring-2 web:focus-within:ring-ring/30 ${searchFocused ? 'border-ring' : 'border-input'}`}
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
        className="h-full w-0 min-w-0 flex-1 rounded-none border-0 bg-transparent dark:bg-transparent px-2 py-2 shadow-none focus-visible:border-transparent focus-visible:ring-0"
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
