import { activityTime } from '@/lib/activity-time';
import { uniqueId } from '@/lib/unique-id';
import { useState } from 'react';
import type { FunctionArgs } from 'convex/server';
import { View } from 'react-native';
import { useSocial, useSocialQuery, useSocialPrivacy, useLastIntent } from '@/lib/social-context';
import { pendingGhostMode } from '@/lib/social-privacy-queue';
import { useTranslation } from '@/lib/language';
import { useNow } from '@/lib/use-now';
import { resolveSocialNight } from '@/lib/social-night';
import { api } from '../../convex/_generated/api';
import Beer from 'lucide-react-native/icons/beer';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Input } from './ui/input';
import { Card } from './ui/card';
import { SocialEntry } from './social-entry';

export function SocialIntent({ venueId }: { venueId?: string }) {
  const { backend, privacyBackend } = useSocial(),
    { t, locale } = useTranslation(),
    { colors } = useAppTheme();
  const ghost = useSocialQuery(api.social.ghost, {}),
    friends = useSocialQuery(api.social.friends, {}),
    own = useSocialQuery(api.social.intent, {});
  const privacy = useSocialPrivacy(),
    now = useNow();
  const cached = useLastIntent();
  const [pending, setPending] = useState<FunctionArgs<typeof api.social.setIntent>>();
  const [choosing, setChoosing] = useState(false),
    [exception, setException] = useState(false),
    [eta, setEta] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const ghosted =
    pendingGhostMode(privacy, now.getTime()) !== 'off' ||
    (ghost.data?.mode !== undefined &&
      ghost.data.mode !== 'off' &&
      (ghost.data.until === null || ghost.data.until > now.getTime()));
  const timeZone = ghost.data?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const latest = own.data ?? cached;
  const stopping = privacy.pending.some(
    (row) => row.mode === 'stop-intent' && row.targetOperationId === latest?.operationId,
  );
  const current = latest && latest.expiresAt > now.getTime() && !stopping ? latest : null;
  if (!backend && !current && !stopping) return null;
  const Container = current || choosing || stopping ? Card : View;
  return (
    <Container className={current || choosing || stopping ? 'gap-3 p-4' : 'gap-2'}>
      {current ? (
        <>
          <Text className="font-semibold">
            {current.kind === 'available'
              ? t('Up for a beer tonight')
              : t('Heading to %{v0}', { v0: current.venueName || t('Decide later') })}
          </Text>
          <Text className="text-xs text-muted-foreground">
            {t('Shared at %{v0}', {
              v0: new Date(current.occurredAt).toLocaleTimeString(locale, {
                hour: 'numeric',
                minute: '2-digit',
              }),
            })}
          </Text>
          {current.eta ? (
            <Text>
              {current.eta < now.getTime()
                ? t('Arrival estimate passed')
                : t('Estimated arrival: %{v0}', {
                    v0: new Date(current.eta).toLocaleTimeString(locale, {
                      hour: 'numeric',
                      minute: '2-digit',
                    }),
                  })}
            </Text>
          ) : null}
          <Text className="text-sm text-muted-foreground">
            {t('Sharing ends at %{v0}', {
              v0: activityTime(current.expiresAt, now.getTime(), locale),
            })}
          </Text>
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            disabled={busy || !privacyBackend}
            onPress={() => {
              setBusy(true);
              void privacyBackend!
                .restrictGhost({
                  mode: 'stop-intent',
                  targetOperationId: current.operationId,
                  operationId: uniqueId(),
                  occurredAt: Date.now(),
                  timeZone,
                })
                .catch((value) => setError(value.message))
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Stop sharing status')}</Text>
          </Button>
        </>
      ) : null}
      {stopping ? (
        <Text accessibilityLiveRegion="polite">{t('Waiting for connection to stop sharing.')}</Text>
      ) : null}
      {!backend && current ? <Text>{t('Offline · last saved status')}</Text> : null}
      {/* Tinted with an icon so the short label reads as an action, not a heading. */}
      <Button
        variant={current ? 'ghost' : 'secondary'}
        disabled={!backend || stopping}
        onPress={() => {
          setChoosing(!choosing);
          setException(false);
          setPending(undefined);
        }}
      >
        {!current && <Beer size={18} color={colors.primary} />}
        <Text>
          {current ? t('Update status') : venueId ? t("I'm coming") : t('Up for a beer tonight')}
        </Text>
      </Button>
      {choosing ? (
        <SocialEntry>
          <View className="gap-3">
            <Text>
              {t('Sharing until %{v0}', {
                v0: activityTime(
                  resolveSocialNight(now.getTime(), timeZone).expiresAt,
                  now.getTime(),
                  locale,
                ),
              })}
            </Text>
            <Text>
              {t('Audience: %{v0}', {
                v0:
                  friends.data?.map((friend) => friend.displayName).join(', ') ||
                  t('No friends selected'),
              })}
            </Text>
            {venueId ? (
              <Input
                accessibilityLabel={t('Arrival estimate · minutes · optional')}
                placeholder={t('Arrival estimate · minutes · optional')}
                value={eta}
                keyboardType="number-pad"
                onChangeText={(value) => {
                  setEta(value);
                  setPending(undefined);
                }}
              />
            ) : null}
            {ghosted ? (
              <Button
                variant={exception ? 'secondary' : 'outline'}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: exception }}
                onPress={() => {
                  setException(!exception);
                  setPending(undefined);
                }}
              >
                <Text>
                  {t('Ghost mode is on. Reveal only this status to the friends shown above.')}
                </Text>
              </Button>
            ) : null}
            <Button
              disabled={
                busy ||
                !ghost.data ||
                !friends.data ||
                (ghosted && !exception) ||
                !privacy.ready ||
                privacy.pending.length > 0
              }
              onPress={() => {
                if (!backend || !ghost.data) return;
                const minutes = eta.trim() ? Number(eta) : undefined;
                if (
                  minutes !== undefined &&
                  (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 240)
                ) {
                  setError('Choose an arrival estimate of 1–240 minutes.');
                  return;
                }
                setBusy(true);
                setError('');
                const occurredAt = Date.now();
                const input: FunctionArgs<typeof api.social.setIntent> = pending || {
                  operationId: uniqueId(),
                  kind: venueId ? 'heading' : 'available',
                  occurredAt,
                  timeZone,
                  privacyRevision: ghost.data.privacyRevision,
                  ghostExceptionConfirmed: exception,
                  ...(venueId ? { venueId } : {}),
                  ...(venueId && minutes !== undefined
                    ? { eta: occurredAt + minutes * 60000 }
                    : {}),
                };
                setPending(input);
                void backend
                  .mutation(api.social.setIntent, input)
                  .then(() => {
                    setChoosing(false);
                    setException(false);
                    setPending(undefined);
                  })
                  .catch((value) => setError(value.message))
                  .finally(() => setBusy(false));
              }}
            >
              <Text>{t('Share this status')}</Text>
            </Button>
            <Button variant="ghost" onPress={() => setChoosing(false)}>
              <Text>{t('Cancel')}</Text>
            </Button>
          </View>
        </SocialEntry>
      ) : null}
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
    </Container>
  );
}
