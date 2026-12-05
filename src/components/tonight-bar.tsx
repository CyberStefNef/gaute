import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import React, { type ReactNode, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Sortable from 'react-native-sortables';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import Minus from 'lucide-react-native/icons/minus';
import Plus from 'lucide-react-native/icons/plus';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { beerCount, PERSONAL_COUNTER, type PlannedBar } from '@/lib/tonight';
import { findCityForVenue, plannedCurrency } from '@/lib/cities';
import { Button } from './ui/button';
import { GroupRatings } from './group-ratings';
import { PlanOptions } from './plan-options';
import Star from 'lucide-react-native/icons/star';
import { Card } from './ui/card';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from './ui/dropdown-menu';
import { Text } from './ui/text';
import { useGauteSpot } from './gaute-spot';
import { useCurrency } from '@/lib/currency-context';
import { priceLabel } from '@/lib/price-estimates';
import { PriceEstimateNote } from './price-estimate-note';
import { useActiveVisit, VisitCheckIn } from './visit-check-in';
import { SocialIntent } from './social-intent';

// Rows re-render on their own store reads; a parent update with the same bar
// entry (sync status, members, errors) skips the whole row.
export const TonightBar = React.memo(function TonightBar({
  entry,
  first,
  last,
  next,
  draggable = false,
  stage,
  compact = false,
  children,
  action,
  menuActions,
}: {
  entry: PlannedBar;
  first: boolean;
  last: boolean;
  /** The personal stop to head to next; `quiet` while you are at another stop. */
  next?: 'lead' | 'quiet';
  draggable?: boolean;
  stage?: string;
  compact?: boolean;
  children?: ReactNode;
  action?: ReactNode;
  menuActions?: ReactNode;
}) {
  const appNavigation = useAppNavigation();
  const { bar, entries, done } = entry;
  const { t, number } = useTranslation();
  const { format } = useCurrency();
  const { colors } = useAppTheme();
  const s = useStore(
    useShallow((state) => ({
      countBeer: state.countBeer,
      currentMemberId: state.currentMemberId,
      groupClosed: state.groupClosed,
      groupMembers: state.groupMembers,
      groupRounds: state.groupRounds,
      isGroupAdmin: state.isGroupAdmin,
      leftTonight: state.leftTonight,
      moveBar: state.moveBar,
      readonly: state.readonly,
      remove: state.remove,
      shared: state.shared,
      toggle: state.toggle,
    })),
  );
  const city = findCityForVenue({ id: bar.venueId, city: bar.city });
  const currency = plannedCurrency(bar);
  const spot = useGauteSpot(
    bar.venue,
    () =>
      appNavigation.open({
        pathname: '/venue/[id]',
        params: { id: bar.venueId },
      }),
    'tonight',
  );
  const [ratingsOpen, setRatingsOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const memberId = s.shared ? s.currentMemberId : PERSONAL_COUNTER;
  const count = memberId ? beerCount(entries, memberId) : 0;
  const others = s.groupMembers.filter(
    (member) => member.id !== memberId && beerCount(entries, member.id) > 0,
  );
  function decrement() {
    const item = entries.find((item) => memberId && beerCount([item], memberId) > 0);
    if (item) s.countBeer(item.id, -1);
  }
  const canRate =
    s.shared &&
    !s.groupClosed &&
    !s.leftTonight &&
    (s.isGroupAdmin || s.groupRounds?.some((round) => round.venueId === bar.venueId));
  // A personal plan has no shared journey, so its stage comes from the evening
  // itself: checking in or counting a beer means you are there; the list marks
  // the stop to head to next and later stops stay short.
  const checkedIn = Boolean(useActiveVisit(bar.venueId));
  const personal = !s.shared && !done;
  const here = stage ? stage === t('Here now') : personal && (checkedIn || count > 0);
  const label =
    stage ?? (personal ? (here ? t('Here now') : next ? t('Up next') : undefined) : undefined);
  const hero = here && !s.readonly;
  // Upcoming and visited personal stops keep a small counter for counting
  // without a check-in and for corrections afterwards.
  const smallCounter = !s.readonly && !stage && !here && (done || next === 'lead');
  const rating = canRate ? (
    <Button
      variant="ghost"
      size="sm"
      className="self-start px-0"
      accessibilityLabel={t('Ratings') + ' · ' + bar.venue}
      onPress={() => setRatingsOpen(true)}
    >
      <Star size={18} color={colors.foreground} />
      <Text>{t('Ratings')}</Text>
    </Button>
  ) : null;
  const Container = stage || compact ? View : Card;
  return (
    <Container
      ref={spot}
      collapsable={false}
      className={
        stage ? 'gap-0 p-3' : compact ? 'gap-0 border-b border-border py-2' : 'mb-2 gap-0 p-3'
      }
    >
      <View className="flex-row items-center gap-2">
        <BarTitle
          draggable={draggable}
          label={t('Details for ') + bar.venue}
          hint={t('Hold and drag to reorder')}
          onPress={() =>
            appNavigation.open({
              pathname: '/venue/[id]',
              params: { id: bar.venueId },
            })
          }
        >
          <View className="flex-row items-center gap-1">
            <View className="min-w-0 flex-1">
              {label && !compact && (
                <Text
                  className={
                    here || stage === t('On our way')
                      ? 'text-xs font-semibold text-primary'
                      : 'text-xs text-muted-foreground'
                  }
                >
                  {label}
                </Text>
              )}
              <Text className={'text-base font-semibold ' + (done ? 'text-muted-foreground' : '')}>
                {bar.venue}
              </Text>
              {city && !stage && (
                <Text className="text-xs text-muted-foreground">{t(city.name)}</Text>
              )}
            </View>
          </View>
        </BarTitle>
        {s.readonly && rating}
        {!s.readonly && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel={t('Manage %{bar}', { bar: bar.venue })}
              >
                <Ellipsis size={19} color={colors.mutedForeground} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {menuActions}
              {canRate && (
                <DropdownMenuItem onPress={() => setRatingsOpen(true)}>
                  <Text>{t('Ratings')}</Text>
                </DropdownMenuItem>
              )}
              {!s.shared && (
                <DropdownMenuItem
                  onPress={() =>
                    entries
                      .filter((item) => item.done === done)
                      .forEach((item) => s.toggle(item.id))
                  }
                >
                  <Text>{t(done ? 'Move to upcoming stops' : 'Finish stop')}</Text>
                </DropdownMenuItem>
              )}
              {!first && (
                <DropdownMenuItem onPress={() => s.moveBar(bar.venueId, -1)}>
                  <Text>{t('Move earlier')}</Text>
                </DropdownMenuItem>
              )}
              {!last && (
                <DropdownMenuItem onPress={() => s.moveBar(bar.venueId, 1)}>
                  <Text>{t('Move later')}</Text>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem destructive onPress={() => setConfirmRemove(true)}>
                <Text>{t('Remove stop')}</Text>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </View>
      {bar.priceEstimate && !compact && (
        <View className="mt-2 gap-1">
          <Text className="text-xs text-muted-foreground">
            {priceLabel(bar, currency ? format(bar.price, currency) : number(bar.price))} ·{' '}
            {number(bar.ml)} ml
          </Text>
          {currency ? (
            <PriceEstimateNote offer={bar} currency={currency} />
          ) : (
            <Text className="text-xs text-muted-foreground">{t('Currency unavailable')}</Text>
          )}
        </View>
      )}
      {children}
      {personal && !s.readonly && here && (
        <View className="mt-1">
          <VisitCheckIn venueId={bar.venueId} status />
        </View>
      )}
      {personal && !s.readonly && !here && next && (
        <View className="mt-3 flex-row items-start gap-2">
          <SocialIntent venueId={bar.venueId} compact />
          <VisitCheckIn venueId={bar.venueId} primary={next === 'lead'} />
        </View>
      )}
      {hero && (
        <View className="mt-3 flex-row items-center gap-3 rounded-xl bg-secondary py-3 pl-4 pr-3">
          <View className="min-w-0 flex-1">
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={t('Your beers at %{bar}: %{count}', {
                bar: bar.venue,
                count,
              })}
              className="text-4xl font-bold tabular-nums text-secondary-foreground"
            >
              {number(count)}
            </Text>
            <Text className="text-xs text-muted-foreground">{t('Your beers')}</Text>
          </View>
          <Button
            variant="outline"
            size="icon"
            className="h-12 w-12 rounded-full"
            accessibilityLabel={t('One fewer beer at %{bar}', {
              bar: bar.venue,
            })}
            disabled={!memberId || count === 0}
            onPress={decrement}
          >
            <Minus size={20} color={colors.foreground} />
          </Button>
          <Button
            size="icon"
            className="h-14 w-14 rounded-full"
            accessibilityLabel={t('One more beer at %{bar}', {
              bar: bar.venue,
            })}
            disabled={!memberId || count >= 999}
            onPress={() => s.countBeer(bar.id, 1)}
          >
            <Plus size={26} color={colors.primaryForeground} />
          </Button>
        </View>
      )}
      {smallCounter && (
        <View className="mt-3 flex-row items-center justify-between gap-3">
          <Text className="text-sm text-muted-foreground">{t('Your beers')}</Text>
          <View className="flex-row items-center rounded-lg bg-background">
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 rounded-r-none"
              accessibilityLabel={t('One fewer beer at %{bar}', {
                bar: bar.venue,
              })}
              disabled={!memberId || count === 0}
              onPress={decrement}
            >
              <Minus size={16} color={colors.foreground} />
            </Button>
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={t('Your beers at %{bar}: %{count}', {
                bar: bar.venue,
                count,
              })}
              className="min-w-8 text-center text-sm font-semibold tabular-nums"
            >
              {number(count)}
            </Text>
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 rounded-l-none"
              accessibilityLabel={t('One more beer at %{bar}', {
                bar: bar.venue,
              })}
              disabled={!memberId || count >= 999}
              onPress={() => s.countBeer(bar.id, 1)}
            >
              <Plus size={16} color={colors.foreground} />
            </Button>
          </View>
        </View>
      )}
      {hero && !!others.length && (
        <Text className="mt-2 text-xs text-muted-foreground">
          {others
            .map((member) => `${member.name}: ${number(beerCount(entries, member.id))}`)
            .join(' · ')}
        </Text>
      )}
      {confirmRemove && !s.readonly && (
        <PlanOptions title={t('Remove stop')} close={() => setConfirmRemove(false)}>
          <View className="gap-3 px-2 pb-2">
            <Text>{t('Remove %{bar} and its beer counts?', { bar: bar.venue })}</Text>
            <View className="flex-row gap-2">
              <Button variant="outline" onPress={() => setConfirmRemove(false)}>
                <Text>{t('Cancel')}</Text>
              </Button>
              <Button
                variant="destructive"
                className="flex-1"
                onPress={() => {
                  entries.forEach((item) => s.remove(item.id));
                  setConfirmRemove(false);
                }}
              >
                <Text>{t('Remove stop')}</Text>
              </Button>
            </View>
          </View>
        </PlanOptions>
      )}
      {action ? <View className="mt-2 flex-row items-center gap-3">{action}</View> : null}
      {ratingsOpen && (
        <PlanOptions title={bar.venue} close={() => setRatingsOpen(false)}>
          <GroupRatings venueId={bar.venueId} venueName={bar.venue} />
        </PlanOptions>
      )}
    </Container>
  );
});

function BarTitle({
  draggable,
  label,
  hint,
  onPress,
  children,
}: {
  draggable: boolean;
  label: string;
  hint: string;
  onPress: () => void;
  children: ReactNode;
}) {
  const style = {
    minHeight: 44,
    minWidth: 0,
    flex: 1,
    justifyContent: 'center' as const,
  };
  if (!draggable)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        style={style}
        onPress={onPress}
      >
        {children}
      </Pressable>
    );
  return (
    <Sortable.Handle style={{ flex: 1, minWidth: 0 }}>
      <Sortable.Touchable
        style={style}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        onAccessibilityTap={onPress}
        onTap={onPress}
        {...(Platform.OS === 'web'
          ? {
              tabIndex: 0,
              onKeyDown: (event) => {
                if ('key' in event && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault();
                  onPress();
                }
              },
            }
          : {})}
      >
        {children}
      </Sortable.Touchable>
    </Sortable.Handle>
  );
}
