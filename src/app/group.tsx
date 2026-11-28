import { useShallow } from 'zustand/react/shallow';
import { uniqueId } from '@/lib/unique-id';
import { useState } from 'react';
import { Modal, View, ScrollView } from 'react-native';
import { SafeAreaView, ModalSafeAreaProvider } from '@/components/ui/safe-area';
import Users from 'lucide-react-native/icons/users';
import Pencil from 'lucide-react-native/icons/pencil';
import { EmptyNote, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { PersonAvatar } from '@/components/person-avatar';
import { SharedQueueControls } from '@/components/shared-queue-controls';
import { CreateGroupButton } from '@/components/create-group-button';
import { InviteButton } from '@/components/invite-button';
import { RoundPayments } from '@/components/round-payments';
import { useStore } from '@/lib/store';
import { useSocial } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useAppTheme } from '@/lib/appearance';
import MoreHorizontal from 'lucide-react-native/icons/ellipsis';
import { Icon } from '@/components/ui/icon';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { beerCount } from '@/lib/tonight';

type Action = 'end' | 'start' | 'leave' | 'discard' | 'remove' | 'block';
function groupActionId() {
  return uniqueId('evening-');
}
export default function Group() {
  const { backend } = useSocial();
  const s = useStore(
      useShallow((state) => ({
        currentGroupProof: state.currentGroupProof,
        currentMemberId: state.currentMemberId,
        discardEndedEveningEdits: state.discardEndedEveningEdits,
        groupAdminMemberId: state.groupAdminMemberId,
        groupClosed: state.groupClosed,
        groupLifecycle: state.groupLifecycle,
        groupMembers: state.groupMembers,
        groupName: state.groupName,
        groupSaved: state.groupSaved,
        groupUnavailable: state.groupUnavailable,
        isGroupAdmin: state.isGroupAdmin,
        leaveShared: state.leaveShared,
        leftTonight: state.leftTonight,
        memberSafety: state.memberSafety,
        notificationGroupId: state.notificationGroupId,
        pendingChanges: state.pendingChanges,
        plan: state.plan,
        ready: state.ready,
        removedFromGroup: state.removedFromGroup,
        readonly: state.readonly,
        reviewShared: state.reviewShared,
        shared: state.shared,
        sharedError: state.sharedError,
      })),
    ),
    { t } = useTranslation(),
    navigation = useAppNavigation(),
    { colors } = useAppTheme();
  const groupKey = (s.notificationGroupId ?? '') + ':' + (s.currentMemberId ?? '');
  const [draft, setDraft] = useState<{ key: string; name: string }>();
  const name = draft?.key === groupKey ? draft.name : undefined;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [nextAdmin, setNextAdmin] = useState('');
  const [pendingConfirmation, setConfirmation] = useState<{
    action: Action;
    id: string;
    key: string;
    memberId?: string;
  }>();
  const confirmation = pendingConfirmation?.key === groupKey ? pendingConfirmation : undefined;
  const candidates = s.isGroupAdmin
    ? s.groupMembers.filter((m) => m.id !== s.currentMemberId && !m.leftTonight)
    : [];
  const needsSuccessor = confirmation?.action === 'leave' && candidates.length > 0;
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
      setConfirmation(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the group. Try again.');
    } finally {
      setBusy(false);
    }
  }
  function confirm(action: Action, memberId?: string) {
    setNextAdmin('');
    setError('');
    setConfirmation({
      action,
      memberId,
      key: groupKey,
      id: groupActionId(),
    });
  }
  return (
    <Screen>
      <ScreenHeader
        title={t('Group')}
        fallback="/tonight"
        action={
          <View className="flex-row items-center">
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Your groups')}
              onPress={() => navigation.open('/groups')}
            >
              <Users size={22} color={colors.primary} />
            </Button>
            {s.shared && !s.groupClosed && !s.readonly && <InviteButton compact />}
            {s.shared && s.isGroupAdmin && !s.readonly && (
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel={t(s.groupSaved ? 'Rename group' : 'Save group')}
                onPress={() => setRenaming(!renaming)}
              >
                <Pencil size={20} color={colors.primary} />
              </Button>
            )}
            {s.shared && !s.readonly && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" accessibilityLabel={t('Group options')}>
                    <Icon as={MoreHorizontal} size={22} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {s.isGroupAdmin ? (
                    <DropdownMenuItem
                      disabled={busy}
                      onPress={() => confirm(s.groupClosed ? 'start' : 'end')}
                    >
                      <Text>
                        {t(s.groupClosed ? 'Start another evening' : 'End tonight for everyone')}
                      </Text>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem disabled={busy} onPress={() => confirm('leave')}>
                    <Text>{t('Leave tonight')}</Text>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </View>
        }
      />
      <ScreenScroll>
        <View className="gap-4">
          {!!error && (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {t(error)}
            </Text>
          )}
          {!s.ready ? (
            <EmptyNote>{t('Loading…')}</EmptyNote>
          ) : !s.shared ? (
            <>
              {s.removedFromGroup && (
                <EmptyNote>{t('You were removed from this group.')}</EmptyNote>
              )}
              <SharedQueueControls expandedByDefault />
            </>
          ) : (
            <>
              <View className="flex-row items-center gap-3">
                <Users size={24} color={colors.primary} />
                <Text className="min-w-0 flex-1 text-lg font-semibold">
                  {s.groupName || t('Tonight’s group')}
                </Text>
                <Text className="shrink-0 text-sm text-muted-foreground">
                  {s.groupMembers.length === 1
                    ? t('1 person')
                    : t('%{count} people', { count: s.groupMembers.length })}
                </Text>
              </View>
              {!s.groupUnavailable && !!s.pendingChanges && (
                <Button variant="outline" disabled={busy} onPress={() => void run(s.reviewShared)}>
                  <Text>{t('Review group sharing')}</Text>
                </Button>
              )}
              {renaming && s.isGroupAdmin && !s.readonly && (
                <View className="flex-row items-center gap-2">
                  <Input
                    className="min-w-0 flex-1"
                    accessibilityLabel={t('Group name')}
                    placeholder={t('Group name')}
                    maxLength={40}
                    value={name ?? s.groupName ?? ''}
                    onChangeText={(value) => setDraft({ key: groupKey, name: value })}
                  />
                  <Button
                    variant="outline"
                    disabled={busy || !(name ?? s.groupName ?? '').trim()}
                    onPress={() =>
                      void run(async () => {
                        await s.groupLifecycle('save', (name ?? s.groupName ?? '').trim());
                        setRenaming(false);
                      })
                    }
                  >
                    <Text>{t('Save')}</Text>
                  </Button>
                </View>
              )}
              {(s.groupClosed || s.leftTonight) && (
                <Card className="gap-3 p-4">
                  <Text className="font-semibold">
                    {t(s.groupClosed ? 'Tonight has ended' : 'You left tonight')}
                  </Text>
                  {!s.groupClosed && !s.readonly && (
                    <Button
                      disabled={busy}
                      onPress={() => void run(() => s.groupLifecycle('join'))}
                    >
                      <Text>{t('Join tonight')}</Text>
                    </Button>
                  )}
                  {s.groupClosed && !s.groupUnavailable && <CreateGroupButton />}
                  {s.groupClosed && s.isGroupAdmin && !s.readonly && (
                    <Button variant="outline" disabled={busy} onPress={() => confirm('start')}>
                      <Text>{t('Start another evening')}</Text>
                    </Button>
                  )}
                  {s.groupClosed && !s.isGroupAdmin && (
                    <Text className="text-sm text-muted-foreground">
                      {t('The admin can start another evening.')}
                    </Text>
                  )}
                </Card>
              )}
              {!s.groupClosed &&
                !s.leftTonight &&
                s.groupMembers.filter((m) => !m.leftTonight).length > 1 && <RoundPayments />}
              <View>
                <Text accessibilityRole="header" className="mb-1 text-lg font-semibold">
                  {t('People')}
                </Text>
                {s.groupMembers.map((member) => (
                  <View
                    key={member.id}
                    className="min-h-14 flex-row items-center gap-3 border-b border-border py-2"
                  >
                    <PersonAvatar name={member.name} />
                    <View className="min-w-0 flex-1 gap-1">
                      <Text numberOfLines={2} className="font-medium">
                        {member.name}
                        {member.id === s.currentMemberId ? ' · ' + t('You') : ''}
                        {member.id === s.groupAdminMemberId ? ' · ' + t('Admin') : ''}
                      </Text>
                      {(member.leftTonight || member.travel || member.checkedInVenueName) && (
                        <Text className="text-sm text-muted-foreground">
                          {member.leftTonight
                            ? t('Left tonight')
                            : member.travel
                              ? t('On the way to %{venue}', { venue: member.travel.venueName })
                              : member.checkedInVenueName}
                        </Text>
                      )}
                    </View>
                    {beerCount(s.plan, member.id) > 0 && (
                      <Text className="text-sm tabular-nums">
                        {t('beerCount', { count: beerCount(s.plan, member.id) })}
                      </Text>
                    )}
                    {s.isGroupAdmin && !s.readonly && member.id !== s.currentMemberId && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={busy}
                            accessibilityLabel={t('Options for %{v0}', { v0: member.name })}
                          >
                            <Icon as={MoreHorizontal} size={22} />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuItem onPress={() => confirm('remove', member.id)}>
                            <Text>{t('Remove from evening')}</Text>
                          </DropdownMenuItem>
                          <DropdownMenuItem destructive onPress={() => confirm('block', member.id)}>
                            <Text>{t('Block')}</Text>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </View>
                ))}
              </View>
              {s.readonly ? (
                <Button
                  variant="outline"
                  disabled={busy || !!s.pendingChanges}
                  onPress={() =>
                    void run(async () => {
                      await s.leaveShared();
                      navigation.open('/tonight', 'replace');
                    })
                  }
                >
                  <Text>{t('Back to personal plan')}</Text>
                </Button>
              ) : null}
              {!!s.pendingChanges && (
                <Card className="gap-2 p-4">
                  <Text>{t('Pending edits: %{count}', { count: s.pendingChanges })}</Text>
                  {(s.groupUnavailable ||
                    s.groupClosed ||
                    s.leftTonight ||
                    s.sharedError.includes('earlier evening')) && (
                    <>
                      <Button variant="ghost" onPress={() => navigation.open('/my-data')}>
                        <Text>{t('Your Gaute data')}</Text>
                      </Button>
                      {!s.groupUnavailable && (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onPress={() => confirm('discard')}
                        >
                          <Text>{t('Discard pending edits')}</Text>
                        </Button>
                      )}
                    </>
                  )}
                </Card>
              )}
            </>
          )}
        </View>
      </ScreenScroll>
      {confirmation && (
        <Modal
          transparent
          visible
          animationType="fade"
          onRequestClose={() => {
            if (!busy) setConfirmation(undefined);
          }}
        >
          <ModalSafeAreaProvider>
            <SafeAreaView className="flex-1 items-center justify-center bg-black/60 p-4">
              <Card accessibilityViewIsModal className="w-full max-w-lg gap-3 p-4">
                <Text className="font-semibold">
                  {t(
                    needsSuccessor
                      ? 'Choose the next admin'
                      : {
                          end: 'End tonight for everyone?',
                          start: 'Start another evening?',
                          leave: 'Leave tonight?',
                          discard: 'Discard pending edits?',
                          remove: 'Remove this membership from the group?',
                          block: 'Block this person and remove them from the group?',
                        }[confirmation.action],
                  )}
                </Text>
                {confirmation.action === 'block' && (
                  <Text className="text-sm leading-5">
                    {t('They leave the group and you no longer see each other in Gaute.')}
                  </Text>
                )}
                {confirmation.action !== 'remove' &&
                  confirmation.action !== 'leave' &&
                  confirmation.action !== 'block' && (
                    <Text className="text-sm leading-5">
                      {t(
                        {
                          end: 'Everyone’s live group activity stops. The group and stops stay saved. Unrevealed ratings stay private.',
                          start:
                            'Keep the stops and group, reset beer counts and the round tally. Other people choose whether to join the new evening.',
                          discard:
                            'These local edits will be removed without being sent. Export your data first if you want to keep a copy.',
                        }[confirmation.action],
                      )}
                    </Text>
                  )}
                {needsSuccessor && (
                  <View className="gap-2">
                    <ScrollView style={{ maxHeight: 224 }} contentContainerStyle={{ gap: 8 }}>
                      {candidates.map((member) => (
                        <Button
                          key={member.id}
                          variant={nextAdmin === member.id ? 'secondary' : 'outline'}
                          className="justify-start"
                          accessibilityRole="radio"
                          accessibilityState={{ checked: nextAdmin === member.id }}
                          disabled={busy}
                          onPress={() => setNextAdmin(member.id)}
                        >
                          <Text>{member.name}</Text>
                        </Button>
                      ))}
                    </ScrollView>
                  </View>
                )}
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onPress={() => setConfirmation(undefined)}
                  >
                    <Text>{t('Cancel')}</Text>
                  </Button>
                  <Button
                    variant={
                      confirmation.action === 'remove' || confirmation.action === 'block'
                        ? 'destructive'
                        : 'default'
                    }
                    disabled={
                      busy || (needsSuccessor && !candidates.some((m) => m.id === nextAdmin))
                    }
                    onPress={() =>
                      void run(async () => {
                        if (confirmation.action === 'discard') await s.discardEndedEveningEdits();
                        else if (confirmation.action === 'remove')
                          await s.memberSafety('remove-member', confirmation.memberId!);
                        else if (confirmation.action === 'block') {
                          await s.memberSafety('block', confirmation.memberId!);
                          // Blocking in Gaute keeps them from rejoining through the link.
                          if (backend)
                            await backend.mutation(api.openEvenings.blockGuestPerson, {
                              ...s.currentGroupProof(),
                              memberId: confirmation.memberId!,
                            });
                          await s.memberSafety('remove-member', confirmation.memberId!);
                        } else {
                          await s.groupLifecycle(
                            confirmation.action,
                            undefined,
                            confirmation.id,
                            confirmation.action === 'leave' && needsSuccessor
                              ? nextAdmin
                              : undefined,
                          );
                          if (confirmation.action === 'leave') {
                            await s.leaveShared();
                            navigation.open('/tonight', 'replace');
                          }
                        }
                      })
                    }
                  >
                    <Text>
                      {t(
                        busy
                          ? 'Saving…'
                          : {
                              end: 'End tonight',
                              start: 'Start another evening',
                              leave: 'Leave tonight',
                              discard: 'Discard pending edits',
                              remove: 'Confirm removal',
                              block: 'Block and remove',
                            }[confirmation.action],
                      )}
                    </Text>
                  </Button>
                </View>
                {!!error && (
                  <Text accessibilityRole="alert" className="text-sm text-destructive">
                    {t(error)}
                  </Text>
                )}
              </Card>
            </SafeAreaView>
          </ModalSafeAreaProvider>
        </Modal>
      )}
    </Screen>
  );
}
