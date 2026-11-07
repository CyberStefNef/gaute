import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import React, { type ReactNode, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Sortable from 'react-native-sortables';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import Minus from 'lucide-react-native/icons/minus';
import Plus from 'lucide-react-native/icons/plus';
import Trash2 from 'lucide-react-native/icons/trash';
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
import { Checkbox } from './ui/checkbox';
import { Text } from './ui/text';
import { useGauteSpot } from './gaute-spot';
import { useCurrency } from '@/lib/currency-context';
import { priceLabel } from '@/lib/price-estimates';
import { PriceEstimateNote } from './price-estimate-note';

// Rows re-render on their own store reads; a parent update with the same bar
// entry (sync status, members, errors) skips the whole row.
export const TonightBar = React.memo(function TonightBar({
  entry,
  first,
  last,
  draggable = false,
  stage,
  compact = false,
  children,
  action,
}: {
  entry: PlannedBar;
  first: boolean;
  last: boolean;
  draggable?: boolean;
  stage?: string;
  compact?: boolean;
  children?: ReactNode;
  action?: ReactNode;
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
    () => appNavigation.open({ pathname: '/venue/[id]', params: { id: bar.venueId } }),
    'tonight',
  );
  const [editing, setEditing] = useState(false);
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
  const Container = compact ? View : Card;
  return (
    <Container
      ref={spot}
      collapsable={false}
      className={compact ? 'gap-0 border-b border-border py-2' : 'mb-2 gap-0 p-3'}
    >
      <View className="flex-row items-center gap-2">
        {!stage && (
          <Checkbox
            accessibilityLabel={t('Visited %{bar}', { bar: bar.venue })}
            checked={done}
            disabled={s.readonly}
            onCheckedChange={() =>
              entries.filter((item) => item.done === done).forEach((item) => s.toggle(item.id))
            }
          />
        )}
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
          {stage && !compact && (
            <Text className="mb-1 text-xs font-semibold text-primary">{stage}</Text>
          )}
          <Text className={'text-sm font-semibold ' + (done ? 'text-muted-foreground' : '')}>
            {bar.venue}
          </Text>
          {city && !stage && <Text className="text-xs text-muted-foreground">{t(city.name)}</Text>}
        </BarTitle>
        {!s.readonly && (
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2"
            accessibilityLabel={t('Manage %{bar}', { bar: bar.venue })}
            accessibilityState={{ expanded: editing }}
            onPress={() => setEditing(!editing)}
          >
            <Ellipsis size={19} color={colors.mutedForeground} />
          </Button>
        )}
      </View>
      {bar.priceEstimate && (!compact || editing) && (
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
      {!s.readonly && (!stage || stage === t('Here now') || editing) && (
        <View className="mt-2 flex-row items-center justify-between gap-2 border-t border-border pt-2">
          <Text className="text-xs text-muted-foreground">{t('Your beers')}</Text>
          <View className="flex-row items-center rounded-md border border-border">
            <Button
              variant="ghost"
              size="icon"
              className="h-10 w-10 rounded-r-none"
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
              className="h-10 w-10 rounded-l-none"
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
      {children}
      {editing && !s.readonly && (
        <View className="mt-2 gap-2 border-t border-border pt-2">
          {!!others.length && (
            <Text className="text-xs text-muted-foreground">
              {others
                .map((member) => `${member.name}: ${number(beerCount(entries, member.id))}`)
                .join(' · ')}
            </Text>
          )}
          {confirmRemove && (
            <View className="gap-2 rounded-md bg-secondary p-3">
              <Text className="text-sm">
                {t('Remove %{bar} and its beer counts?', { bar: bar.venue })}
              </Text>
              <View className="flex-row gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  onPress={() => entries.forEach((item) => s.remove(item.id))}
                >
                  <Text>{t('Remove bar')}</Text>
                </Button>
                <Button variant="outline" size="sm" onPress={() => setConfirmRemove(false)}>
                  <Text>{t('Cancel')}</Text>
                </Button>
              </View>
            </View>
          )}
          <View className="flex-row items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Move ') + bar.venue + t(' earlier')}
              disabled={first}
              onPress={() => s.moveBar(bar.venueId, -1)}
            >
              <ChevronUp size={19} color={colors.mutedForeground} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Move ') + bar.venue + t(' later')}
              disabled={last}
              onPress={() => s.moveBar(bar.venueId, 1)}
            >
              <ChevronDown size={19} color={colors.mutedForeground} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Remove ') + bar.venue + t(' from tonight')}
              onPress={() => setConfirmRemove(true)}
            >
              <Trash2 size={18} color={colors.destructive} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onPress={() => {
                setEditing(false);
                setConfirmRemove(false);
              }}
            >
              <Text>{t('Done')}</Text>
            </Button>
          </View>
        </View>
      )}
      {action ||
      (s.shared &&
        !s.groupClosed &&
        !s.leftTonight &&
        (!compact || editing) &&
        (s.isGroupAdmin || s.groupRounds?.some((round) => round.venueId === bar.venueId))) ? (
        <View
          className={
            action
              ? 'mt-3 flex-row items-center gap-2 border-t border-border pt-2'
              : 'flex-row items-center justify-end'
          }
        >
          {action}
          {s.shared &&
          !s.groupClosed &&
          !s.leftTonight &&
          (!compact || editing) &&
          (s.isGroupAdmin || s.groupRounds?.some((round) => round.venueId === bar.venueId)) ? (
            <Button
              variant="ghost"
              size="icon"
              className="ml-auto"
              accessibilityLabel={t('Ratings') + ' · ' + bar.venue}
              onPress={() => setRatingsOpen(true)}
            >
              <Star size={20} color={colors.primary} />
            </Button>
          ) : null}
        </View>
      ) : null}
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
  const style = { minHeight: 44, minWidth: 0, flex: 1, justifyContent: 'center' as const };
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
