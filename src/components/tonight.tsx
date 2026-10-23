import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { View, Pressable } from 'react-native';
import { router } from 'expo-router';
import MapPin from 'lucide-react-native/icons/map-pin';
import Plus from 'lucide-react-native/icons/plus';
import Star from 'lucide-react-native/icons/star';
import Users from 'lucide-react-native/icons/users';
import { Button } from './ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { Text } from './ui/text';
import { useStore } from '@/lib/store';
import { contentStyle } from './screen';
import { RoundPayments } from './round-payments';
import { GroupJourney } from './group-journey';
import { GroupRatings } from './group-ratings';
import { SharedQueueControls } from './shared-queue-controls';
import SavedGroups from './saved-groups';
import SavedRoutes from './saved-routes';
import { plannedBars, beerCount, PERSONAL_COUNTER } from '@/lib/tonight';
import { TonightBarList } from './tonight-bar-list';
import Animated, { useAnimatedRef } from 'react-native-reanimated';
import { InviteButton } from './invite-button';
import { useGauteSpot } from './gaute-spot';
import { useGaute } from '@/lib/gaute-context';
import { CompanionScrollProvider, useCompanionScroll } from '@gaute/companion-engine/react-native';

type Panel = 'plan' | 'people' | 'ratings';
export default function Tonight({
  onExplore,
  initialPanel = 'plan',
}: {
  onExplore: () => void;
  initialPanel?: Panel;
}) {
  const appNavigation = useAppNavigation();
  const { t, number: money } = useTranslation();
  const { colors } = useAppTheme();
  const s = useStore(
    useShallow((state) => ({
      currentMemberId: state.currentMemberId,
      groupMembers: state.groupMembers,
      groupRounds: state.groupRounds,
      memberName: state.memberName,
      pendingChanges: state.pendingChanges,
      plan: state.plan,
      readonly: state.readonly,
      remove: state.remove,
      savedGroups: state.savedGroups,
      shared: state.shared,
      sharedError: state.sharedError,
      sharedStatus: state.sharedStatus,
      syncShared: state.syncShared,
    })),
  );
  const gaute = useGaute();
  const scrollableRef = useAnimatedRef<Animated.ScrollView>();
  const scroll = useCompanionScroll('tonight', scrollableRef);
  const addSpot = useGauteSpot(t('Add a bar'), onExplore, 'tonight');
  const setPanel = (section: Panel) => router.setParams({ section });
  const [showDone, setShowDone] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const currentPanel = s.shared ? initialPanel : 'plan';
  const bars = plannedBars(s.plan);
  const pending = bars.filter((p) => !p.done),
    completed = bars.filter((p) => p.done);
  const myId = s.shared ? s.currentMemberId : PERSONAL_COUNTER;
  const voting = s.groupRounds.filter(
    (r) =>
      r.status === 'voting' &&
      !s.readonly &&
      !!s.currentMemberId &&
      r.eligibleMemberIds.includes(s.currentMemberId) &&
      r.myScore === undefined,
  );
  const currentGroup = s.savedGroups.find((g) => g.current);
  return (
    <View className="min-h-0 flex-1">
      <View className="border-b border-border bg-card px-3 pb-2">
        <View className="w-full max-w-3xl self-center">
          <View className="min-h-14 flex-row items-center gap-3 py-1">
            <Users size={18} color={colors.mutedForeground} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text numberOfLines={1} className="text-sm font-semibold">
                {s.shared ? currentGroup?.label || t('Shared group') : t('Your plan')}
              </Text>
              {s.shared && (
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                  {s.readonly
                    ? t('View only')
                    : s.memberName
                      ? t('You: %{v0}', { v0: s.memberName })
                      : t('Enter your name.')}
                </Text>
              )}
            </View>
            <InviteButton />
          </View>
          {s.shared && (
            <>
              <View
                accessibilityRole="tablist"
                accessibilityLabel={t('Tonight sections')}
                className="flex-row rounded-xl bg-background p-1"
              >
                {(
                  [
                    { key: 'plan', label: t('Stops') },
                    { key: 'people', label: t('People') },
                    { key: 'ratings', label: t('Ratings') },
                  ] as const
                ).map(({ key, label }) => (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityLabel={
                      label + (key === 'ratings' && voting.length ? t(', your rating needed') : '')
                    }
                    accessibilityState={{ selected: currentPanel === key }}
                    aria-selected={currentPanel === key}
                    onPress={() => setPanel(key)}
                    className={
                      'min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-lg ' +
                      (currentPanel === key ? 'bg-secondary' : '')
                    }
                  >
                    <Text
                      className={
                        'text-sm ' +
                        (currentPanel === key
                          ? 'font-semibold text-primary'
                          : 'text-muted-foreground')
                      }
                    >
                      {label}
                    </Text>
                    {key === 'ratings' && voting.length > 0 && (
                      <View className="h-2 w-2 rounded-full bg-primary" />
                    )}
                  </Pressable>
                ))}
              </View>
              {(s.sharedStatus === 'offline' || !!s.sharedError) && (
                <View className="mt-2 gap-1">
                  <Text accessibilityRole="alert" className="text-xs text-destructive">
                    {s.sharedError
                      ? t(s.sharedError)
                      : s.pendingChanges
                        ? t('Offline · edits saved on this device')
                        : t('Offline · showing last saved group update')}
                  </Text>
                  <Button
                    variant="outline"
                    size="sm"
                    className="self-start"
                    disabled={retrying}
                    onPress={() => {
                      setRetrying(true);
                      void s.syncShared().finally(() => setRetrying(false));
                    }}
                  >
                    <Text>{retrying ? t('Connecting…') : t('Retry connection')}</Text>
                  </Button>
                </View>
              )}
            </>
          )}
        </View>
      </View>
      <Animated.ScrollView
        onScroll={scroll.onScroll}
        onScrollBeginDrag={scroll.begin}
        onMomentumScrollBegin={scroll.begin}
        scrollEventThrottle={16}
        ref={scrollableRef}
        onScrollEndDrag={() => gaute.pageChanged()}
        onMomentumScrollEnd={() => gaute.pageChanged()}
        showsVerticalScrollIndicator={false}
        key={currentPanel}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentContainerStyle={{
          ...contentStyle,
          padding: 12,
          paddingBottom: 24,
        }}
      >
        <CompanionScrollProvider
          offset={scroll.offset}
          activity={scroll.activity}
          readOffset={scroll.readOffset}
        >
          {currentPanel === 'plan' ? (
            <>
              {s.plan.length > 0 && (
                <View className="mb-2 flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-semibold">
                    {t('barCount', { count: bars.length })}
                    {myId ? ` · ${t('Your beers')}: ${money(beerCount(s.plan, myId))}` : ''}
                  </Text>
                  <Button
                    variant="ghost"
                    size="sm"
                    accessibilityLabel={t('View queue map')}
                    onPress={() => appNavigation.open('/queue-map')}
                  >
                    <MapPin size={17} color={colors.primary} />
                    <Text>{t('Map')}</Text>
                  </Button>
                </View>
              )}
              {voting.length > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="mb-3 justify-start"
                  onPress={() => setPanel('ratings')}
                >
                  <Star size={16} color={colors.primary} />
                  <Text>{t('Your rating is needed')}</Text>
                </Button>
              )}
              {!s.plan.length && (
                <View ref={addSpot} collapsable={false} className="gap-3 py-5">
                  <Text className="font-semibold">{t('No bars planned')}</Text>
                  <Button className="self-start" onPress={onExplore}>
                    <Plus size={18} color={colors.primaryForeground} />
                    <Text>{s.readonly ? t('Explore') : t('Add a bar')}</Text>
                  </Button>
                </View>
              )}
              {s.shared ? (
                <GroupJourney />
              ) : (
                <TonightBarList entries={pending} scrollableRef={scrollableRef} />
              )}
              {!s.shared && !!completed.length && (
                <Accordion
                  type="single"
                  collapsible
                  value={showDone ? 'finished' : ''}
                  onValueChange={(value) => setShowDone(value === 'finished')}
                  className="mt-2"
                >
                  <AccordionItem value="finished" className="border-0">
                    <AccordionTrigger
                      className="min-h-11 items-center py-2"
                      accessibilityLabel={t('Visited ·') + ' ' + completed.length}
                    >
                      <Text>
                        {t('Visited ·')} {completed.length}
                      </Text>
                    </AccordionTrigger>
                    <AccordionContent className="pb-0">
                      <TonightBarList entries={completed} scrollableRef={scrollableRef} />
                      {!s.readonly && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="self-start"
                          onPress={() => {
                            if (confirmClear) {
                              completed
                                .flatMap((entry) => entry.entries)
                                .forEach((item) => s.remove(item.id));
                              setConfirmClear(false);
                            } else setConfirmClear(true);
                          }}
                        >
                          <Text>
                            {confirmClear
                              ? t('Remove %{v0} visited bars and their counts? Tap to confirm', {
                                  v0: completed.length,
                                })
                              : t('Clear visited bars')}
                          </Text>
                        </Button>
                      )}
                      {confirmClear && (
                        <Button variant="ghost" size="sm" onPress={() => setConfirmClear(false)}>
                          <Text>{t('Keep visited bars')}</Text>
                        </Button>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              )}
              {!!s.plan.length && (
                <Button variant="ghost" size="sm" className="mt-2 self-start" onPress={onExplore}>
                  <Plus size={17} color={colors.primary} />
                  <Text>{s.readonly ? t('Explore') : t('Add a bar')}</Text>
                </Button>
              )}
              {!s.shared && (
                <View className="mt-4">
                  <SharedQueueControls />
                  <SavedGroups />
                </View>
              )}
              <RoundPayments />
              <SavedRoutes />
            </>
          ) : currentPanel === 'people' ? (
            <>
              <View className="mt-4 gap-2 rounded-md border border-border bg-card p-3">
                <Text className="text-sm font-semibold">{t('Beers tonight')}</Text>
                {s.groupMembers.map((member) => (
                  <View key={member.id} className="flex-row items-center justify-between gap-2">
                    <View className="min-w-0 flex-1 gap-1">
                      <Text className="text-sm font-semibold">{member.name}</Text>
                      <Text className="text-xs text-muted-foreground">
                        {member.travel
                          ? t('On the way to %{venue}', { venue: member.travel.venueName })
                          : member.checkedInVenueName || t('Not checked in')}
                      </Text>
                    </View>
                    <Text className="text-sm tabular-nums">
                      {t('beerCount', { count: beerCount(s.plan, member.id) })}
                    </Text>
                  </View>
                ))}
              </View>
              <View className="mt-4">
                <SharedQueueControls />
                <SavedGroups />
              </View>
            </>
          ) : (
            <GroupRatings />
          )}
        </CompanionScrollProvider>
      </Animated.ScrollView>
    </View>
  );
}
