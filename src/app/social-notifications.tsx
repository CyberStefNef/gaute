import { useState } from 'react';
import { View } from 'react-native';
import { makeFunctionReference } from 'convex/server';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { supportsPush, pushToken } from '@/lib/notifications';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { SettingsSection } from '@/components/settings-section';
import { FieldStatus } from '@/components/ui/field-status';
import { SettingToggle } from '@/components/setting-toggle';
import { TimeInput } from '@/components/time-input';
import { Icon } from '@/components/ui/icon';
import X from 'lucide-react-native/icons/x';
import { Text } from '@/components/ui/text';
import { MenuListItem } from '@/components/ui/menu-list';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { Button } from '@/components/ui/button';
import type { Doc } from '../../convex/_generated/dataModel';
type Preferences = Pick<Doc<'socialNotificationPreferences'>, 'alerts' | 'quiet'> & {
  deviceEnabled: boolean;
  available: boolean;
};
const mutation = (name: string) => makeFunctionReference<'mutation'>(name);
export default function SocialNotifications() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  return (
    <Screen>
      <ScreenHeader title={t('Notification settings')} fallback="/social-inbox" />
      <ScreenScroll>
        <SettingsSection title={t('Group')}>
          <MenuListItem
            divider
            title={t('Group alerts')}
            description={t('Alerts from the group you are in')}
            onPress={() => navigation.open('/notifications')}
          />
        </SettingsSection>
        <SocialEntry requireName={false}>
          <PreferencesScreen />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function PreferencesScreen() {
  const { backend } = useSocial(),
    { t, language } = useTranslation(),
    value = useSocialQuery(makeFunctionReference<'query'>('socialNotifications:preference'), {}),
    prefs = value.data as Preferences | undefined;
  const devices = useSocialQuery(makeFunctionReference<'query'>('socialNotifications:devices'), {});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function run(work: () => Promise<void>) {
    if (busy || !backend) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Settings unavailable.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SettingsSection title={t('This device')}>
        {supportsPush && (!prefs || prefs.available) ? (
          <SettingToggle
            label={t('Friends push alerts')}
            checked={prefs?.deviceEnabled}
            busy={busy}
            disabled={busy || !prefs?.available}
            onPress={() =>
              void run(async () => {
                if (prefs!.deviceEnabled)
                  await backend!.mutation(mutation('socialNotifications:disable'), {});
                else {
                  const token = await pushToken(true);
                  if (!token)
                    throw Error(
                      'Notification permission was not granted. Your inbox remains available.',
                    );
                  await backend!.mutation(mutation('socialNotifications:register'), {
                    token,
                    language,
                  });
                }
              })
            }
          />
        ) : (
          <FieldStatus
            title={t('Friends push alerts')}
            description={t(
              supportsPush
                ? 'Push notifications are unavailable.'
                : 'Push notifications require the mobile app.',
            )}
          />
        )}
      </SettingsSection>
      {prefs && (
        <SettingsSection title={t('Alerts')}>
          {(['invitations', 'reminders', 'checkIns'] as const).map((key) => (
            <SettingToggle
              key={key}
              label={t(
                {
                  invitations: 'Invitations and responses',
                  reminders: 'Event reminders',
                  checkIns: 'Friend check-ins',
                }[key],
              )}
              checked={prefs.alerts[key]}
              disabled={busy}
              busy={busy}
              onPress={() =>
                void run(() =>
                  backend!.mutation(mutation('socialNotifications:save'), {
                    alerts: { ...prefs.alerts, [key]: !prefs.alerts[key] },
                    quiet: prefs.quiet,
                  }),
                )
              }
            />
          ))}
        </SettingsSection>
      )}
      {prefs ? (
        <SettingsSection>
          <QuietHours
            key={JSON.stringify(prefs.quiet)}
            value={prefs}
            disabled={busy}
            save={(next) =>
              run(() => backend!.mutation(mutation('socialNotifications:save'), next))
            }
          />
        </SettingsSection>
      ) : null}
      {devices.data?.length ? (
        <SettingsSection title={t('Notification devices')}>
          {devices.data.map(
            (device: { id: string; label: string; enabled: boolean; current: boolean }) => (
              <View key={device.id} className="flex-row items-center gap-3">
                <View className="min-w-0 flex-1">
                  <Text>{device.label || t('Unnamed device')}</Text>
                  <Text className="text-sm text-muted-foreground">
                    {device.current ? `${t('This device')} · ` : ''}
                    {t(device.enabled ? 'On' : 'Off')}
                  </Text>
                </View>
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={busy}
                  accessibilityLabel={`${t('Remove this notification device')}: ${device.label || t('Unnamed device')}`}
                  onPress={() =>
                    void run(() =>
                      backend!.mutation(mutation('socialNotifications:forget'), { id: device.id }),
                    )
                  }
                >
                  <Icon as={X} size={18} />
                </Button>
              </View>
            ),
          )}
        </SettingsSection>
      ) : null}
      {devices.error ? <Text accessibilityRole="alert">{t(devices.error)}</Text> : null}
      {!!(error || value.error) && <Text accessibilityRole="alert">{t(error || value.error)}</Text>}
    </>
  );
}
const time = (n: number) =>
  `${Math.floor(n / 60)
    .toString()
    .padStart(2, '0')}:${(n % 60).toString().padStart(2, '0')}`;
function parse(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw Error('Use quiet hours in HH:mm format.');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
function QuietHours({
  value,
  disabled,
  save,
}: {
  value: Preferences;
  disabled: boolean;
  save: (next: Pick<Preferences, 'alerts' | 'quiet'>) => Promise<void>;
}) {
  const { t } = useTranslation(),
    [start, setStart] = useState(time(value.quiet.startsMinute)),
    [end, setEnd] = useState(time(value.quiet.endsMinute)),
    [error, setError] = useState('');
  return (
    <>
      <SettingToggle
        label={t('Quiet hours')}
        checked={value.quiet.enabled}
        disabled={disabled}
        onPress={() =>
          void save({
            alerts: value.alerts,
            quiet: { ...value.quiet, enabled: !value.quiet.enabled },
          })
        }
      />
      {value.quiet.enabled ? (
        <>
          <View className="flex-row gap-3">
            <TimeInput label={t('From')} value={start} disabled={disabled} onChange={setStart} />
            <TimeInput label={t('Until')} value={end} disabled={disabled} onChange={setEnd} />
          </View>
          {value.quiet.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone ? (
            <Text className="text-sm text-muted-foreground">
              {t('Times in %{v0}', {
                v0: value.quiet.timeZone.split('/').at(-1)!.replaceAll('_', ' '),
              })}
            </Text>
          ) : null}
          {start === end ? (
            <Text className="text-sm text-muted-foreground">{t('Alerts muted all day')}</Text>
          ) : null}
          <Button
            variant="outline"
            className="self-start"
            disabled={
              disabled ||
              (start === time(value.quiet.startsMinute) && end === time(value.quiet.endsMinute))
            }
            onPress={() => {
              setError('');
              try {
                void save({
                  alerts: value.alerts,
                  quiet: {
                    enabled: true,
                    startsMinute: parse(start),
                    endsMinute: parse(end),
                    timeZone: value.quiet.timeZone,
                  },
                });
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Invalid quiet hours.');
              }
            }}
          >
            <Text>{t('Save quiet hours')}</Text>
          </Button>
        </>
      ) : null}
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
    </>
  );
}
