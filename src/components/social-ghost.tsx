import { uniqueId } from '@/lib/unique-id';
import { useRef, useState } from 'react';
import { View, type ViewInstance } from 'react-native';
import Ghost from 'lucide-react-native/icons/ghost';
import CircleAlert from 'lucide-react-native/icons/circle-alert';
import Clock from 'lucide-react-native/icons/clock';
import { useSocial, useSocialQuery, useSocialPrivacy, useLastGhost } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useNow } from '@/lib/use-now';
import { resolveSocialNight } from '@/lib/social-night';
import { api } from '../../convex/_generated/api';
import { ghostControlState } from './social-privacy-state';
import { SocialEntry } from './social-entry';
import { Button } from './ui/button';
import { SettingsSection } from './settings-section';
import { SettingToggle } from './setting-toggle';
import { Text } from './ui/text';
import { useTourTarget } from './use-tour-target';

function useGhostControl() {
  const { backend, privacyBackend } = useSocial();
  const privacy = useSocialPrivacy();
  const query = useSocialQuery(api.social.ghost, {});
  const cached = useLastGhost();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = ghostControlState({
    server: query.data,
    cached,
    privacy,
    now: now.getTime(),
    connected: Boolean(backend),
    canQueue: Boolean(privacyBackend?.getPrivacy()),
    busy,
    queryError: query.error,
  });
  const timeZone = state.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const until = state.until ?? resolveSocialNight(now.getTime(), timeZone).expiresAt;
  async function change(mode: 'off' | 'tonight' | 'indefinite') {
    if (mode === 'off' ? !state.canTurnOff : !state.canRestrict) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'off' && backend && state.latest) {
        await backend.mutation(api.social.setGhost, {
          mode,
          timeZone,
          expectedRevision: state.latest.privacyRevision,
        });
      } else if (mode !== 'off' && privacyBackend) {
        await privacyBackend.restrictGhost({
          operationId: uniqueId(),
          mode,
          timeZone,
          occurredAt: Date.now(),
        });
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Sharing could not be updated.');
    } finally {
      setBusy(false);
    }
  }
  return {
    ...state,
    connected: Boolean(backend),
    loading: Boolean(backend && !state.latest && !query.error),
    busy,
    error: error || privacy.error || query.error,
    timeZone,
    until,
    change,
  };
}

/** Header action: no account-name gate and no optimistic privacy relaxation. */
export function SocialGhost() {
  const control = useGhostControl();
  const { state: session, busy: connecting } = useSocial();
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const button = useRef<ViewInstance>(null);
  useTourTarget('ghost', button);
  const loading = session === null || connecting || control.loading;
  const unavailable = !loading && !control.canRestrict && !control.active && !control.busy;
  const problem = Boolean(control.error) || unavailable;
  const status = control.pending
    ? t('Pending')
    : problem
      ? t('Check privacy')
      : control.busy
        ? t('Saving…')
        : loading
          ? t('Loading…')
          : '';
  const fullExpiry =
    control.mode === 'indefinite'
      ? t('Invisible until you turn it off')
      : t('Tonight ends at %{v0}', {
          v0:
            new Date(control.until).toLocaleString(locale, {
              timeZone: control.timeZone,
            }) + ` · ${control.timeZone}`,
        });
  return (
    <Button
      ref={button}
      variant="ghost"
      size="icon"
      className={control.active ? 'relative bg-secondary p-0' : 'relative p-0'}
      accessibilityRole={problem && !control.active ? 'button' : 'switch'}
      accessibilityLabel={t(
        problem && !control.active
          ? 'Privacy details'
          : control.active
            ? 'Ghost mode on'
            : 'Ghost mode',
      )}
      accessibilityState={{
        checked:
          !control.active && (loading || problem || !control.latest) ? undefined : control.active,
        busy: control.busy || loading,
        disabled: control.busy || loading || (control.active && !control.canTurnOff),
      }}
      accessibilityHint={[
        status,
        control.active
          ? fullExpiry
          : t(problem ? 'Connect for privacy controls' : 'Go invisible tonight'),
      ]
        .filter(Boolean)
        .join('. ')}
      disabled={control.busy || loading || (control.active && !control.canTurnOff)}
      onLongPress={() =>
        navigation.open({
          pathname: '/settings',
          params: { section: 'privacy' },
        })
      }
      onPress={() => {
        if (problem)
          navigation.open({
            pathname: '/settings',
            params: { section: 'privacy' },
          });
        else void control.change(control.active ? 'off' : 'tonight');
      }}
    >
      <Ghost size={22} color={colors.primary} />
      {problem || control.pending ? (
        <View className="absolute right-1 top-1 rounded-full bg-card">
          {problem ? (
            <CircleAlert size={14} color={colors.destructive} />
          ) : (
            <Clock size={14} color={colors.primary} />
          )}
        </View>
      ) : control.active ? (
        <View className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary" />
      ) : null}
    </Button>
  );
}

/** Duration and disclosure belong with the rest of the user's privacy settings. */
export function SocialPrivacySettings() {
  const control = useGhostControl();
  const { t, locale } = useTranslation();
  return (
    <SettingsSection title={t('Privacy')}>
      {!control.connected && !control.canRestrict ? (
        <SocialEntry requireName={false} purpose="privacy">
          <View />
        </SocialEntry>
      ) : (
        <>
          <SettingToggle
            label={t('Ghost mode')}
            checked={control.loading ? undefined : control.active}
            busy={control.busy || control.loading}
            disabled={
              control.busy ||
              control.loading ||
              (control.active ? !control.canTurnOff : !control.canRestrict)
            }
            onPress={() => void control.change(control.active ? 'off' : 'tonight')}
          />
          <Text className="text-sm text-muted-foreground">
            {t('Hides this night’s shared activity. Information already seen cannot be recalled.')}
          </Text>
          {control.active ? (
            <>
              <Text className="text-sm">
                {control.active && control.mode === 'indefinite'
                  ? t('Invisible until you turn it off')
                  : t('Tonight ends at %{v0}', {
                      v0:
                        new Date(control.until).toLocaleString(locale, {
                          timeZone: control.timeZone,
                        }) + ` · ${control.timeZone}`,
                    })}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  variant={control.mode === 'tonight' ? 'secondary' : 'outline'}
                  size="sm"
                  accessibilityRole="radio"
                  accessibilityState={{ checked: control.mode === 'tonight' }}
                  disabled={control.loading || !control.canRestrict || control.active}
                  onPress={() => void control.change('tonight')}
                >
                  <Text>{t('Tonight')}</Text>
                </Button>
                <Button
                  variant={control.mode === 'indefinite' ? 'secondary' : 'outline'}
                  size="sm"
                  accessibilityRole="radio"
                  accessibilityState={{
                    checked: control.mode === 'indefinite',
                  }}
                  disabled={
                    control.loading || !control.canRestrict || control.mode === 'indefinite'
                  }
                  onPress={() => void control.change('indefinite')}
                >
                  <Text>{t('Until I turn it off')}</Text>
                </Button>
              </View>
            </>
          ) : null}
          {!control.connected ? (
            <Text className="text-sm">
              {t('Shared activity will be hidden when you reconnect.')}
            </Text>
          ) : null}
          {control.pending ? (
            <Text accessibilityLiveRegion="polite" className="text-sm">
              {t('Waiting for connection to hide your shared activity')}
            </Text>
          ) : null}
        </>
      )}
      {control.error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(control.error)}
        </Text>
      ) : null}
    </SettingsSection>
  );
}
