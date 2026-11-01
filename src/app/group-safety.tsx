import { useShallow } from 'zustand/react/shallow';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { GroupDataDeletion } from '@/components/group-data-deletion';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import type { ReportReason, ReportTarget } from '@/lib/shared-protocol';

const reasons: { value: ReportReason; label: string }[] = [
  { value: 'abuse', label: 'Bullying or harassment' },
  { value: 'hate', label: 'Hateful or threatening content' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Other concern' },
];
export default function GroupSafety() {
  const { t } = useTranslation();
  const s = useStore(
    useShallow((state) => ({
      blockedMemberIds: state.blockedMemberIds,
      currentMemberId: state.currentMemberId,
      groupMembers: state.groupMembers,
      isGroupAdmin: state.isGroupAdmin,
      memberSafety: state.memberSafety,
      plan: state.plan,
      readonly: state.readonly,
      reportContent: state.reportContent,
      shareUrl: state.shareUrl,
      shared: state.shared,
      sharedRoutes: state.sharedRoutes,
    })),
  );
  const navigation = useAppNavigation();
  const [target, setTarget] = useState<{ target: ReportTarget; targetId: string; label: string }>();
  const [reason, setReason] = useState<ReportReason>('abuse');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [removeMember, setRemoveMember] = useState<string>();
  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
      if (success) setMessage(success);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Could not save this change. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  function selectReport(type: ReportTarget, id: string, label: string) {
    setTarget({ target: type, targetId: id, label });
    setDetails('');
    setMessage('');
    setError('');
  }
  return (
    <Screen>
      <ScreenHeader title={t('Group safety')} />
      <ScreenScroll>
        <View className="gap-2">
          <Text className="text-sm leading-5 text-muted-foreground">
            {t('Report harassment, threats or spam. Gaute support reviews reports.')}
          </Text>
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onPress={() => void Linking.openURL('mailto:stef.mue02@gmail.com')}
          >
            <Text>{t('Contact support')}</Text>
          </Button>
        </View>
        {!!error && (
          <Text accessibilityRole="alert" className="my-3 text-sm text-destructive">
            {t(error)}
          </Text>
        )}
        {!!message && (
          <Text accessibilityLiveRegion="polite" className="my-3 text-sm">
            {t(message)}
          </Text>
        )}
        {!s.shared ? (
          <Text className="my-4">{t('Open a group first.')}</Text>
        ) : (
          <>
            <Card className="mt-4 gap-3 p-4">
              <Text className="font-semibold">{t('Report content')}</Text>
              <Button
                variant="outline"
                disabled={busy}
                onPress={() => selectReport('group', '', t('Group content'))}
              >
                <Text>{t('Report a concern about this group')}</Text>
              </Button>
              {s.sharedRoutes.map((route) => (
                <View key={route.id} className="gap-2 border-t border-border pt-3">
                  <Text>{route.name}</Text>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onPress={() => selectReport('route', route.id, route.name)}
                  >
                    <Text>{t('Report route')}</Text>
                  </Button>
                </View>
              ))}
              {s.plan
                .filter((item) => !!item.note)
                .map((item) => (
                  <View key={item.id} className="gap-2 border-t border-border pt-3">
                    <Text>{item.venue}</Text>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onPress={() => selectReport('item', item.id, item.venue)}
                    >
                      <Text>{t('Report note or item')}</Text>
                    </Button>
                  </View>
                ))}
            </Card>
            {!!target && (
              <Card className="mt-4 gap-3 p-4">
                <Text className="font-semibold">
                  {t('Reporting')}: {target.label}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {reasons.map((option) => (
                    <Button
                      key={option.value}
                      size="sm"
                      variant={reason === option.value ? 'secondary' : 'outline'}
                      accessibilityState={{ selected: reason === option.value }}
                      disabled={busy}
                      onPress={() => setReason(option.value)}
                    >
                      <Text>{t(option.label)}</Text>
                    </Button>
                  ))}
                </View>
                <Input
                  accessibilityLabel={t('Additional details (optional)')}
                  placeholder={t('Additional details (optional)')}
                  multiline
                  maxLength={1000}
                  value={details}
                  editable={!busy}
                  onChangeText={setDetails}
                />
                <Text className="text-xs text-muted-foreground">
                  {t(
                    'Your report is private to Gaute support. Do not include passwords or invite links.',
                  )}
                </Text>
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(async () => {
                      const id = await s.reportContent({
                        target: target.target,
                        targetId: target.targetId,
                        reason,
                        details,
                      });
                      setTarget(undefined);
                      setDetails('');
                      setMessage(t('Report sent. Reference: ') + id);
                    }, '')
                  }
                >
                  <Text>{t(busy ? 'Sending…' : 'Send report')}</Text>
                </Button>
                <Button variant="outline" disabled={busy} onPress={() => setTarget(undefined)}>
                  <Text>{t('Cancel')}</Text>
                </Button>
              </Card>
            )}
            {!s.readonly && (
              <Card className="mt-4 gap-3 p-4">
                <Text className="font-semibold">{t('Members')}</Text>
                <Text className="text-sm leading-6 text-muted-foreground">
                  {t('Block their content, invitations and alerts. They remain in the group.')}
                </Text>
                {s.groupMembers
                  .filter((member) => member.id !== s.currentMemberId)
                  .map((member) => (
                    <View key={member.id} className="gap-2 border-t border-border pt-3">
                      <Text className="font-semibold">{member.name}</Text>
                      <View className="flex-row flex-wrap items-start gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onPress={() => selectReport('member', member.id, member.name)}
                        >
                          <Text>{t('Report member')}</Text>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onPress={() =>
                            void run(() => s.memberSafety('block', member.id), 'Member blocked.')
                          }
                        >
                          <Text>{t('Block member')}</Text>
                        </Button>
                        {s.isGroupAdmin &&
                          (removeMember === member.id ? (
                            <View className="w-full gap-2">
                              <Text>{t('Remove this membership from the group?')}</Text>
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={busy}
                                onPress={() =>
                                  void run(async () => {
                                    await s.memberSafety('remove-member', member.id);
                                    setRemoveMember(undefined);
                                  }, 'Membership removed.')
                                }
                              >
                                <Text>{t('Confirm removal')}</Text>
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onPress={() => setRemoveMember(undefined)}
                              >
                                <Text>{t('Cancel')}</Text>
                              </Button>
                            </View>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onPress={() => setRemoveMember(member.id)}
                            >
                              <Text>{t('Remove member')}</Text>
                            </Button>
                          ))}
                      </View>
                    </View>
                  ))}
                {s.blockedMemberIds.map((id, index) => (
                  <View key={id} className="gap-2 border-t border-border pt-3">
                    <Text>
                      {t('Blocked member')} {index + 1}
                    </Text>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onPress={() =>
                        void run(() => s.memberSafety('unblock', id), 'Member unblocked.')
                      }
                    >
                      <Text>{t('Unblock member')}</Text>
                    </Button>
                  </View>
                ))}
              </Card>
            )}
            <GroupDataDeletion
              invite={s.shareUrl}
              onDeleted={() => navigation.open('/account', 'replace')}
            />
          </>
        )}
      </ScreenScroll>
    </Screen>
  );
}
