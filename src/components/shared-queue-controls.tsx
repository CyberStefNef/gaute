import { useAccountName } from '@/lib/use-account-name';
import { isViewToken, parseInvite } from '@/lib/shared-protocol';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { View, Platform } from 'react-native';
import { useAppNavigation } from '@/lib/use-app-navigation';
import ScanLine from 'lucide-react-native/icons/scan-line';
import Users from 'lucide-react-native/icons/users';
import Smartphone from 'lucide-react-native/icons/smartphone';
import { Text } from './ui/text';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { useStore } from '@/lib/store';
import { Card } from './ui/card';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { openQueueInApp } from '@/lib/link-actions';

export function SharedQueueControls({
  expandedByDefault = false,
}: { expandedByDefault?: boolean } = {}) {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const s = useStore(
    useShallow((state) => ({
      createShared: state.createShared,
      currentMemberId: state.currentMemberId,
      joinShared: state.joinShared,
      leaveShared: state.leaveShared,
      memberName: state.memberName,
      pendingChanges: state.pendingChanges,
      pendingOnlineActions: state.pendingOnlineActions,
      retryOnlineActions: state.retryOnlineActions,
      rejectedChanges: state.rejectedChanges,
      discardRejectedChanges: state.discardRejectedChanges,
      readonly: state.readonly,
      ready: state.ready,
      renameMember: state.renameMember,
      shareUrl: state.shareUrl,
      shared: state.shared,
      sharedStatus: state.sharedStatus,
      syncShared: state.syncShared,
    })),
  );
  const { displayName: name, ready: nameReady } = useAccountName();
  const manualInvite = Platform.OS === 'web';
  const [invite, setInvite] = useState(''),
    [expanded, setExpanded] = useState(expandedByDefault);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  let viewer = false;
  try {
    viewer = isViewToken(parseInvite(invite).token);
  } catch {}
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'Sharing unavailable. Check your connection and try again.'
          : e instanceof Error
            ? e.message
            : 'Could not connect',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mb-3 gap-0 px-3 py-1">
      <Accordion
        type="single"
        collapsible
        value={expandedByDefault || expanded ? 'settings' : ''}
        onValueChange={(value) => {
          if (!expandedByDefault) setExpanded(value === 'settings');
        }}
      >
        <AccordionItem value="settings" className="border-0">
          {!expandedByDefault && (
            <AccordionTrigger
              className="min-h-11 items-center gap-2 py-2"
              accessibilityLabel={s.shared ? t('Group settings') : t('Plan with friends')}
            >
              <Users size={18} color={colors.primary} />
              <Text className="flex-1 text-left text-sm font-medium">
                {s.shared ? t('Group settings') : t('Plan with friends')}
              </Text>
            </AccordionTrigger>
          )}
          <AccordionContent className="pb-0">
            <View
              className={expandedByDefault ? 'gap-3 py-3' : 'gap-3 border-t border-border pt-3'}
            >
              {!name && (
                <Button variant="outline" onPress={() => appNavigation.open('/account')}>
                  <Text>{t('Add your name in Account')}</Text>
                </Button>
              )}
              {s.shared && (
                <>
                  {!!s.pendingOnlineActions && (
                    <View className="gap-2">
                      <Text className="text-xs text-muted-foreground">
                        {t(
                          'Some online actions need confirmation. Retry to check their saved results.',
                        )}
                      </Text>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onPress={() => void run(s.retryOnlineActions)}
                      >
                        <Text>{t('Retry unfinished actions')}</Text>
                      </Button>
                    </View>
                  )}
                  {!!s.rejectedChanges && (
                    <View className="gap-2">
                      <Text className="text-xs text-muted-foreground">
                        {t('Some edits were rejected. Discard them to sync your other changes.')}
                      </Text>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onPress={() => void run(s.discardRejectedChanges)}
                      >
                        <Text>{t('Discard rejected edits')}</Text>
                      </Button>
                    </View>
                  )}
                </>
              )}
              {!s.shared && !s.readonly && (
                <Button
                  disabled={busy || !s.ready || !nameReady || !name.trim()}
                  onPress={() =>
                    void run(async () => {
                      await s.createShared(name.trim());
                      setExpanded(false);
                    })
                  }
                >
                  <Text>{busy ? t('Creating…') : t('Create shared plan')}</Text>
                </Button>
              )}
              <View className="gap-3 border-t border-border pt-3">
                <View className="gap-3">
                  {Platform.OS !== 'web' && (
                    <Button
                      variant="outline"
                      disabled={busy || !s.ready || !!s.pendingChanges}
                      onPress={() => appNavigation.open('/scan')}
                    >
                      <ScanLine size={18} color={colors.primary} />
                      <Text>{t('Join')}</Text>
                    </Button>
                  )}
                  {manualInvite && (
                    <>
                      <Input
                        accessibilityLabel={t('Friend invite link')}
                        value={invite}
                        onChangeText={setInvite}
                        placeholder={t('Paste an invite link')}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                      />
                      <Button
                        variant="outline"
                        disabled={
                          busy ||
                          !s.ready ||
                          !!s.pendingChanges ||
                          !invite.trim() ||
                          (!viewer && (!nameReady || !name.trim()))
                        }
                        onPress={() =>
                          void run(async () => {
                            await s.joinShared(
                              invite,
                              viewer ? undefined : name.trim() || undefined,
                            );
                            setInvite('');
                            setExpanded(false);
                          })
                        }
                      >
                        <Text>{busy ? t('Opening…') : t('Open shared plan')}</Text>
                      </Button>
                    </>
                  )}
                </View>
              </View>
              {s.shared && (
                <View className="gap-1 border-t border-border pt-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onPress={() => appNavigation.open('/group-safety')}
                  >
                    <Text>{t('Group safety')}</Text>
                  </Button>
                  {Platform.OS === 'web' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-start"
                      disabled={busy}
                      onPress={() => void run(() => openQueueInApp(s.shareUrl))}
                    >
                      <Smartphone size={15} color={colors.primary} />
                      <Text>{t('Open in app')}</Text>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-start"
                    disabled={!!s.pendingChanges || busy}
                    onPress={() => void run(s.leaveShared)}
                  >
                    <Text>{t('Back to personal plan')}</Text>
                  </Button>
                  {!!s.pendingChanges && (
                    <Text className="text-xs text-muted-foreground">
                      {t('Waiting for edits to sync before switching plans.')}
                    </Text>
                  )}
                </View>
              )}
            </View>
          </AccordionContent>
          {!!error && (
            <Text accessibilityRole="alert" className="mt-3 text-sm text-destructive">
              {t(error)}
            </Text>
          )}
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
