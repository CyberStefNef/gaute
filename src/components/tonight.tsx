import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useMemo, useRef, useState } from 'react';
import { View, type ViewInstance } from 'react-native';
import MapPin from 'lucide-react-native/icons/map-pin';
import Plus from 'lucide-react-native/icons/plus';
import Dices from 'lucide-react-native/icons/dices';
import Footprints from 'lucide-react-native/icons/footprints';
import { Button } from './ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { Text } from './ui/text';
import { useStore } from '@/lib/store';
import { EmptyNote, contentStyle } from './screen';
import { GroupJourney } from './group-journey';
import { plannedBars } from '@/lib/tonight';
import { connectionProblem } from '@/lib/group-connection-toast';
import { TonightBarList } from './tonight-bar-list';
import Animated, { useAnimatedRef } from 'react-native-reanimated';
import { useGauteSpot } from './gaute-spot';
import { useGaute } from '@/lib/gaute-context';
import { CompanionScrollProvider, useCompanionScroll } from '@gaute/companion-engine/react-native';
import { Card } from './ui/card';
import { CreateGroupButton } from './create-group-button';
import { GroupButton } from './group-button';
import { GuideAnswers, nightAnswers } from './route-guide';
import { InviteButton } from './invite-button';
import { useTourTarget } from './use-tour-target';

export default function Tonight({ onExplore }: { onExplore: () => void }) {
  const appNavigation = useAppNavigation();
  // In a group, the tour points at the group's name instead of Plan with friends.
  const groupButton = useRef<ViewInstance>(null);
  useTourTarget('group', groupButton);
  const routeButton = useRef<ViewInstance>(null);
  useTourTarget('route-planner', routeButton);
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const s = useStore(
    useShallow((state) => ({
      groupClosed: state.groupClosed,
      groupName: state.groupName,
      groupUnavailable: state.groupUnavailable,
      leaveShared: state.leaveShared,
      removedFromGroup: state.removedFromGroup,
      leftTonight: state.leftTonight,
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
      sharedConnection: state.sharedConnection,
      syncShared: state.syncShared,
    })),
  );
  const gaute = useGaute();
  const scrollableRef = useAnimatedRef<Animated.ScrollView>();
  const scroll = useCompanionScroll('tonight', scrollableRef, {
    inset: contentStyle.paddingBottom,
  });
  const addSpot = useGauteSpot(t('Add a bar'), onExplore, 'tonight');
  // Opening the group, a stale error beside a finished sync or an edit the
  // person must fix is not a connection problem; the shared notice explains it.
  const problem = connectionProblem({
    status: s.sharedStatus,
    connection: s.sharedConnection,
    error: s.sharedError,
  });
  const connectionNeeded =
    !!s.sharedError && typeof problem === 'string' && problem !== 'connecting';
  const [showDone, setShowDone] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  // Sync status, members and errors re-render Tonight often; regroup the plan
  // only when it changes so unchanged bar rows keep their props and skip work.
  const { pending, completed } = useMemo(() => {
    const bars = plannedBars(s.plan);
    return {
      pending: bars.filter((p) => !p.done),
      completed: bars.filter((p) => p.done),
    };
  }, [s.plan]);
  return (
    <View className="min-h-0 flex-1">
      <Animated.ScrollView
        onScroll={scroll.onScroll}
        onContentSizeChange={scroll.onContentSizeChange}
        onScrollBeginDrag={scroll.begin}
        onMomentumScrollBegin={scroll.begin}
        scrollEventThrottle={16}
        ref={scrollableRef}
        onScrollEndDrag={() => gaute.pageChanged()}
        onMomentumScrollEnd={() => gaute.pageChanged()}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentContainerStyle={contentStyle}
      >
        <CompanionScrollProvider
          offset={scroll.offset}
          activity={scroll.activity}
          readOffset={scroll.readOffset}
          extent={scroll.extent}
        >
          <View className="gap-4">
            {/* The first stop card says what is next; only a finished plan needs a line. */}
            {!s.shared && s.plan.length > 0 && !pending.length ? (
              <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
                {t('All stops visited')}
              </Text>
            ) : null}
            {s.removedFromGroup && !s.shared ? (
              <EmptyNote>{t('You were removed from this group.')}</EmptyNote>
            ) : null}
            {s.shared && (s.groupClosed || s.leftTonight || s.groupUnavailable) ? (
              <InactiveGroup
                name={s.groupName || t('Tonight’s group')}
                message={t(
                  s.groupUnavailable
                    ? 'This group can no longer be reached from this device. Your own plan is still here.'
                    : s.groupClosed
                      ? 'Tonight has ended'
                      : 'You left tonight',
                )}
                canCreate={s.groupClosed && !s.groupUnavailable}
                // The same exit /group offers; pending edits must be resolved there first.
                onLeave={s.readonly && !s.pendingChanges ? s.leaveShared : undefined}
                onOpen={() => appNavigation.open('/group')}
              />
            ) : s.shared || s.plan.length > 0 ? (
              <View className="gap-3">
                <View className="flex-row items-center justify-between gap-2">
                  {s.shared ? (
                    <Button
                      ref={groupButton}
                      variant="ghost"
                      className="min-w-0 flex-1 justify-start bg-transparent px-0"
                      accessibilityLabel={t('Manage group')}
                      onPress={() => appNavigation.open('/group')}
                    >
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text numberOfLines={1} className="text-left text-base font-semibold">
                          {s.groupName || t('Tonight’s group')}
                        </Text>
                        <Text className="text-left text-xs text-muted-foreground">
                          {s.groupUnavailable || connectionNeeded
                            ? t('Connection needed')
                            : s.groupMembers.length === 1
                              ? t('1 person')
                              : t('%{count} people', {
                                  count: s.groupMembers.length,
                                })}
                        </Text>
                      </View>
                    </Button>
                  ) : (
                    <Text
                      accessibilityRole="header"
                      className="min-w-0 flex-1 text-lg font-semibold"
                    >
                      {t('Stops')}
                    </Text>
                  )}
                  {!!s.plan.length && (
                    <Button
                      variant="ghost"
                      size="icon"
                      accessibilityLabel={t('View stops map')}
                      onPress={() => appNavigation.open('/queue-map')}
                    >
                      <MapPin size={20} color={colors.foreground} />
                    </Button>
                  )}
                  {s.shared ? (
                    !s.readonly && <InviteButton compact />
                  ) : !s.groupUnavailable ? (
                    <View ref={addSpot} collapsable={false}>
                      <Button
                        variant="ghost"
                        size="icon"
                        onPress={onExplore}
                        accessibilityLabel={s.readonly ? t('Explore') : t('Add a bar')}
                      >
                        <Plus size={22} color={colors.foreground} />
                      </Button>
                    </View>
                  ) : null}
                </View>
                {!s.plan.length && !s.groupUnavailable ? (
                  <Text className="text-sm text-muted-foreground">{t('No stops yet')}</Text>
                ) : null}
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
              </View>
            ) : (
              // An empty night starts with the one question that plans it.
              <View ref={routeButton} collapsable={false} className="gap-3">
                <Text accessibilityRole="header" className="text-xl font-semibold">
                  {t('What kind of night?')}
                </Text>
                <GuideAnswers
                  answers={nightAnswers(false, t, (kind) =>
                    appNavigation.open({ pathname: '/route', params: { kind } }),
                  )}
                />
              </View>
            )}
            <GroupButton />
            <View className="flex-row items-center gap-4">
              <Button
                variant="ghost"
                size="sm"
                className="min-w-0 flex-1 gap-2 px-0"
                onPress={() => appNavigation.open('/games')}
              >
                <Dices size={18} color={colors.mutedForeground} />
                <Text>{t('Play a game')}</Text>
              </Button>
              {s.plan.length > 0 && (
                <Button
                  ref={routeButton}
                  variant="ghost"
                  size="sm"
                  className="min-w-0 flex-1 gap-2 px-0"
                  onPress={() => appNavigation.open('/route')}
                >
                  <Footprints size={18} color={colors.mutedForeground} />
                  <Text>{t('Where next?')}</Text>
                </Button>
              )}
            </View>
          </View>
        </CompanionScrollProvider>
      </Animated.ScrollView>
    </View>
  );
}

function InactiveGroup({
  name,
  message,
  onLeave,
  onOpen,
  canCreate,
}: {
  name: string;
  message: string;
  onLeave?: () => Promise<void>;
  onOpen: () => void;
  canCreate: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Card className="gap-3 p-4">
      <View className="gap-1">
        <Text accessibilityRole="header" numberOfLines={1} className="text-lg font-semibold">
          {name}
        </Text>
        <Text className="text-sm text-muted-foreground">{message}</Text>
      </View>
      {canCreate && <CreateGroupButton />}
      <View className="flex-row flex-wrap gap-2">
        {onLeave ? (
          <Button
            disabled={busy}
            onPress={() => {
              setBusy(true);
              setError('');
              void onLeave()
                .catch((e: unknown) =>
                  setError(
                    e instanceof Error ? e.message : 'Could not update the group. Try again.',
                  ),
                )
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Back to personal plan')}</Text>
          </Button>
        ) : null}
        <Button variant={onLeave || canCreate ? 'outline' : 'default'} onPress={onOpen}>
          <Text>{t('Open group')}</Text>
        </Button>
      </View>
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
    </Card>
  );
}
