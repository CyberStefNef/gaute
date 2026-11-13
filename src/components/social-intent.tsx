import { activityTime } from '@/lib/activity-time';
import { uniqueId } from '@/lib/unique-id';
import { useState } from 'react';
import type { FunctionArgs } from 'convex/server';
import { View } from 'react-native';
import { useSocial, useSocialQuery, useSocialPrivacy, useLastIntent } from '@/lib/social-context';
import { pendingGhostMode } from '@/lib/social-privacy-queue';
import { useTranslation } from '@/lib/language';
import { useNow } from '@/lib/use-now';
import { api } from '../../convex/_generated/api';
import Beer from 'lucide-react-native/icons/beer';
import { useAppTheme } from '@/lib/appearance';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Input } from './ui/input';
import { Card } from './ui/card';
import { SocialEntry } from './social-entry';
import { PlanOptions } from './plan-options';

export function SocialIntent({
  venueId,
  compact = false,
}: {
  venueId?: string;
  compact?: boolean;
}) {
  const { backend, privacyBackend } = useSocial(),
    { t, locale } = useTranslation(),
    { colors } = useAppTheme();
  const ghost = useSocialQuery(api.social.ghost, {}),
    friends = useSocialQuery(api.social.friends, {}),
    own = useSocialQuery(api.social.intent, {});
  const privacy = useSocialPrivacy(),
    now = useNow();
  const cached = useLastIntent();
  const [showAudience, setShowAudience] = useState(false);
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
  function closeEditor() {
    setChoosing(false);
    setException(false);
    setPending(undefined);
    setShowAudience(false);
    setError('');
  }
  const audienceLabel = !friends.data
    ? t('Loading…')
    : friends.data.length === 1
      ? t('1 friend')
      : friends.data.length
        ? t('All %{v0} friends', { v0: friends.data.length })
        : t('No friends yet');
  const stopButton = (
    <Button
      variant="ghost"
      size="sm"
      className="self-start"
      disabled={busy || !privacyBackend}
      onPress={() => {
        if (!current || !privacyBackend) return;
        setBusy(true);
        void privacyBackend
          .restrictGhost({
            mode: 'stop-intent',
            targetOperationId: current.operationId,
            operationId: uniqueId(),
            occurredAt: Date.now(),
            timeZone,
          })
          .then(() => {
            if (compact) closeEditor();
          })
          .catch((value) => setError(value.message))
          .finally(() => setBusy(false));
      }}
    >
      <Text>{t('Stop sharing status')}</Text>
    </Button>
  );
  const Container = !compact && (current || stopping) ? Card : View;
  return (
    <Container
      className={compact ? 'min-w-0 flex-1 gap-2' : current || stopping ? 'gap-3 p-4' : 'gap-2'}
    >
      {current && !compact ? (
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
          {stopButton}
        </>
      ) : null}
      {stopping ? (
        <Text accessibilityLiveRegion="polite">{t('Waiting for connection to stop sharing.')}</Text>
      ) : null}
      {!backend && current ? <Text>{t('Offline · last saved status')}</Text> : null}
      <View className="flex-row items-center gap-2">
        <Button
          size={compact ? 'sm' : 'default'}
          className="min-w-0 flex-1"
          accessibilityLabel={
            current ? t('Update status') : venueId ? t('On my way') : t('Up for a beer tonight')
          }
          variant={compact ? 'outline' : current ? 'ghost' : 'secondary'}
          disabled={(!backend && !(compact && current)) || stopping}
          onPress={() => {
            setChoosing(true);
            setShowAudience(false);
            setError('');
            setException(false);
            setPending(undefined);
          }}
        >
          {!current && !compact && <Beer size={18} color={colors.primary} />}
          <Text>
            {current ? t('Update status') : venueId ? t('On my way') : t('Up for a beer tonight')}
          </Text>
        </Button>
      </View>
      {choosing ? (
        <PlanOptions
          title={current ? t('Update status') : venueId ? t('On my way') : t('Up for a beer')}
          close={closeEditor}
        >
          <SocialEntry>
            <View className="gap-3 px-2 pb-2">
              <View className="items-start">
                {ghosted ? (
                  <Text className="py-2 text-sm font-medium">{audienceLabel}</Text>
                ) : (
                  <Button
                    variant="link"
                    size="sm"
                    className="justify-start px-0"
                    disabled={!friends.data}
                    accessibilityLabel={t('View status audience')}
                    accessibilityState={{ expanded: showAudience }}
                    onPress={() => setShowAudience(!showAudience)}
                  >
                    <Text>{audienceLabel}</Text>
                  </Button>
                )}
              </View>
              {showAudience || ghosted ? (
                <View className="gap-1 border-b border-border pb-3">
                  {friends.data?.map((friend) => (
                    <Text key={friend.id} className="text-sm">
                      {friend.displayName}
                    </Text>
                  ))}
                </View>
              ) : null}
              {venueId ? (
                <Input
                  accessibilityLabel={t('Arrival estimate · minutes · optional')}
                  placeholder={t('Minutes, optional')}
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
                  <Text>{t('Ghost is on. Share only this status with these friends.')}</Text>
                </Button>
              ) : null}
              {error ? (
                <Text accessibilityRole="alert" className="text-sm text-destructive">
                  {t(error)}
                </Text>
              ) : null}
              <View className="flex-row items-center gap-2 pt-1">
                <Button variant="outline" onPress={closeEditor}>
                  <Text>{t('Cancel')}</Text>
                </Button>
                <Button
                  className="min-w-0 flex-1"
                  disabled={
                    !backend ||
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
                      .then(closeEditor)
                      .catch((value) => setError(value.message))
                      .finally(() => setBusy(false));
                  }}
                >
                  <Text>{t('Share status')}</Text>
                </Button>
              </View>
            </View>
          </SocialEntry>
          {!backend && error ? (
            <Text accessibilityRole="alert" className="px-2 text-sm text-destructive">
              {t(error)}
            </Text>
          ) : null}
          {compact && current ? <View className="px-2 pb-2">{stopButton}</View> : null}
        </PlanOptions>
      ) : null}
      {error && !choosing ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
    </Container>
  );
}
