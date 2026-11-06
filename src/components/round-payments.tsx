import { useShallow } from 'zustand/react/shallow';
import { useState } from 'react';
import { View } from 'react-native';
import Wallet from 'lucide-react-native/icons/wallet';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

export function RoundPayments() {
  const s = useStore(
    useShallow((state) => ({
      groupMembers: state.groupMembers,
      paymentRound: state.paymentRound,
      paymentRounds: state.paymentRounds,
      paymentsHidden: state.paymentsHidden,
      ownPaymentsHidden: state.ownPaymentsHidden,
      shareOwnPaymentDetails: state.shareOwnPaymentDetails,
      readonly: state.readonly,
      shared: state.shared,
      sharedStatus: state.sharedStatus,
      syncShared: state.syncShared,
    })),
  );
  const { t, number } = useTranslation();
  const { colors } = useAppTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = s.paymentRounds;
  const next = s.groupMembers.find((member) => member.id === state?.order[state.nextIndex]);
  const offline = s.sharedStatus === 'offline';
  async function run(action: 'start' | 'paid' | 'undo') {
    setBusy(true);
    setError('');
    try {
      await s.paymentRound(action);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Could not update rounds. Check who pays next and try again.',
      );
      await s.syncShared().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  if (!s.shared || (s.readonly && !state && !s.paymentsHidden)) return null;
  const sharePrompt = s.ownPaymentsHidden && !s.readonly && (
    <>
      <Button
        variant="outline"
        disabled={busy || offline}
        onPress={() => {
          setBusy(true);
          setError('');
          void s
            .shareOwnPaymentDetails()
            .catch((value) =>
              setError(value instanceof Error ? value.message : 'Could not update rounds.'),
            )
            .finally(() => setBusy(false));
        }}
      >
        <Text>{t('Review my round details')}</Text>
      </Button>
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
    </>
  );
  if (s.paymentsHidden)
    return (
      <Card className="mb-3 gap-3 p-3">
        <Text className="font-semibold">{t('Round details are private')}</Text>
        {s.ownPaymentsHidden ? (
          <Text>{t('Share your round details so everyone can see the order.')}</Text>
        ) : (
          <Text>{t('Waiting for others to share their round details.')}</Text>
        )}
        {sharePrompt}
      </Card>
    );
  return (
    <Card className="gap-0 p-4">
      <View className="min-h-11 flex-row items-center gap-3">
        <Wallet size={20} color={colors.primary} />
        <View className="min-w-0 flex-1">
          <Text className="text-sm text-muted-foreground">
            {t(state ? 'Next round' : 'Who pays the round?')}
          </Text>
          {state && (
            <Text
              numberOfLines={1}
              accessibilityLiveRegion="polite"
              className="text-sm font-semibold"
            >
              {next?.name || t('Group member')}
            </Text>
          )}
        </View>
        {!s.readonly && (
          <Button
            size="sm"
            variant="outline"
            disabled={
              busy || offline || (!!state && !next) || (!state && s.groupMembers.length < 2)
            }
            accessibilityLabel={
              next ? t('Mark %{name}’s round as paid', { name: next.name }) : t('Start round order')
            }
            onPress={() => void run(state ? 'paid' : 'start')}
          >
            <Text>{busy ? t('Saving…') : t(state ? 'Paid round' : 'Start rounds')}</Text>
          </Button>
        )}
      </View>
      {!state && s.groupMembers.length < 2 && (
        <Text className="mt-2 text-xs text-muted-foreground">
          {t('Invite a friend to start rounds.')}
        </Text>
      )}
      {state && (
        <Accordion type="single" collapsible className="mt-1">
          <AccordionItem value="rounds" className="border-0">
            <AccordionTrigger className="min-h-11 py-2">
              <Text className="text-xs text-muted-foreground">
                {t('Rounds paid')} ·{' '}
                {number(Object.values(state.counts).reduce((sum, count) => sum + count, 0))}
              </Text>
            </AccordionTrigger>
            <AccordionContent className="pb-0">
              <View className="gap-2 border-t border-border pt-2">
                {state.order.map((id, index) => {
                  const member = s.groupMembers.find((member) => member.id === id);
                  return (
                    <View key={id} className="flex-row items-center gap-2">
                      <Text className="w-5 text-xs text-muted-foreground">{number(index + 1)}</Text>
                      <Text
                        numberOfLines={1}
                        className={
                          'min-w-0 flex-1 text-sm ' + (id === next?.id ? 'font-semibold' : '')
                        }
                      >
                        {member?.name || t('Group member')}
                      </Text>
                      {id === next?.id && <Text className="text-xs text-primary">{t('Next')}</Text>}
                      <Text
                        className="min-w-6 text-right text-sm tabular-nums"
                        accessibilityLabel={t('%{name}: %{count} rounds paid', {
                          name: member?.name || t('Group member'),
                          count: state.counts[id] || 0,
                        })}
                      >
                        {number(state.counts[id] || 0)}
                      </Text>
                    </View>
                  );
                })}
                <Text className="text-xs text-muted-foreground">
                  {t('The order repeats. New members join at the end.')}
                </Text>
                {!s.readonly && !!state.lastPayment && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="self-start"
                    disabled={busy || offline}
                    onPress={() => void run('undo')}
                  >
                    <Text>{t('Undo last round')}</Text>
                  </Button>
                )}
              </View>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {s.ownPaymentsHidden ? (
        <View className="mt-3 gap-2 border-t border-border pt-3">
          <Text className="text-sm text-muted-foreground">
            {t('Share your round details so everyone can see the order.')}
          </Text>
          {sharePrompt}
        </View>
      ) : null}
      {!s.ownPaymentsHidden && !!error && (
        <Text accessibilityRole="alert" className="mt-2 text-xs text-destructive">
          {t(error)}
        </Text>
      )}
    </Card>
  );
}
