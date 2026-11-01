import { useState } from 'react';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { calendarReturnTarget, openCalendarAuthorization } from '@/lib/calendar-authorization';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { View } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

export default function Calendar() {
  const { enabled, backend, connect } = useSocial(),
    { t } = useTranslation();
  const status = useSocialQuery(api.calendarConsent.status, {});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [selectedConnection, setSelectedConnection] = useState<Id<'calendarConnections'> | null>(
    null,
  );
  const connection =
    status.data?.connections.find((row) => row.id === selectedConnection) ??
    status.data?.connections.find((row) => row.state !== 'disconnected') ??
    status.data?.connections[0];
  async function authorize(connectionId?: Id<'calendarConnections'>) {
    setBusy(true);
    setError('');
    try {
      const current = backend || (await connect());
      if (!current)
        throw Error('Calendar connection is unavailable. Your saved plans remain safe.');
      const begin = await current.action(api.calendarAuth.begin, {
        returnTo: calendarReturnTarget(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(connectionId ? { connectionId } : {}),
      });
      if (!(await openCalendarAuthorization(begin.url)))
        await current.action(api.calendarAuth.cancel, { consentId: begin.consentId });
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Calendar connection is unavailable.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <ScreenHeader title={t('Calendar sync')} fallback="/calendar" />
      <ScreenScroll>
        <View className="gap-4 py-3">
          <Text className="text-lg font-semibold">Google Calendar</Text>
          {(status.data?.connections.length ?? 0) > 1 && (
            <>
              <Text>{t('Choose a calendar')}</Text>
              {status.data!.connections.map((row, index) => (
                <Button
                  key={row.id}
                  variant="outline"
                  disabled={busy || connection?.id === row.id}
                  onPress={() => setSelectedConnection(row.id)}
                >
                  <Text>
                    {t('Calendar %{count}', { count: index + 1 })} ·{' '}
                    {t(
                      row.state === 'connected'
                        ? 'Connected'
                        : row.state === 'needsReconnect'
                          ? 'Reconnect needed'
                          : row.state === 'disconnected'
                            ? 'Disconnected'
                            : 'Connecting…',
                    )}
                  </Text>
                </Button>
              ))}
            </>
          )}
          {status.data?.googleAvailable && connection?.state !== 'connected' && (
            <Text>
              {t('Sync confirmed events you organize or join.')}{' '}
              {t('Gaute only manages its own calendar.')}
            </Text>
          )}
          {error || status.error ? (
            <Text accessibilityRole="alert">{t(error || status.error)}</Text>
          ) : null}
          {status.data?.permissionRemoval ? (
            <Text>
              {t('Calendar updates have stopped. Provider permission removal is still pending.')}
            </Text>
          ) : null}
          {status.data?.setup && !['connected', 'failed'].includes(status.data.setup.phase) ? (
            <Button
              variant="outline"
              disabled={busy}
              onPress={() => {
                setBusy(true);
                void backend!
                  .action(api.calendarAuth.cancel, { consentId: status.data!.setup!.id })
                  .catch((value) => setError(value.message))
                  .finally(() => setBusy(false));
              }}
            >
              <Text>{t('Cancel calendar setup')}</Text>
            </Button>
          ) : null}
          {!enabled || (status.data && !status.data.googleAvailable && !connection) ? (
            <Text>{t('Calendar connection is not available yet.')}</Text>
          ) : connection?.state === 'initializing' ? (
            <Text accessibilityLiveRegion="polite">{t('Finishing calendar setup…')}</Text>
          ) : connection?.state === 'connected' ? (
            <>
              <Text accessibilityLiveRegion="polite">{t('Connected')}</Text>
              {connection.hasPending ? <Text>{t('Calendar changes are queued.')}</Text> : null}
              {connection.hasPaused ? (
                <Text>{t('Some entries are paused. Update the plan to resume them.')}</Text>
              ) : null}
              <Button
                variant="outline"
                disabled={busy}
                onPress={() => {
                  setBusy(true);
                  setError('');
                  void backend!
                    .action(api.calendarAuth.disconnect, {
                      connectionId: connection.id,
                      keepEntries: true,
                    })
                    .catch((value) => setError(value.message))
                    .finally(() => setBusy(false));
                }}
              >
                <Text>{t('Disconnect and keep entries')}</Text>
              </Button>
            </>
          ) : (
            <>
              {connection?.state === 'needsReconnect' ? (
                <Text>{t('Reconnect the original Google account to resume synchronization.')}</Text>
              ) : null}
              {status.data?.setup?.phase === 'failed' ? (
                <Text>{t('Calendar setup failed. Try again.')}</Text>
              ) : null}
              {status.data && !status.data.googleAvailable ? (
                <Text className="text-muted-foreground">
                  {t('Calendar connection is not available yet.')}
                </Text>
              ) : null}
              <Button
                className="self-start"
                disabled={
                  busy ||
                  Boolean(
                    status.data && (!status.data.googleAvailable || status.data.permissionRemoval),
                  )
                }
                onPress={() => void authorize(connection?.id)}
              >
                <Text>
                  {busy
                    ? t('Connecting…')
                    : connection
                      ? t('Reconnect Google Calendar')
                      : t('Connect Google Calendar')}
                </Text>
              </Button>
            </>
          )}
        </View>
      </ScreenScroll>
    </Screen>
  );
}
