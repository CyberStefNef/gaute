import { useAppNavigation } from '@/lib/use-app-navigation';
import { View } from 'react-native';
import { useSocial, useSocialQuery, useVisitJournal } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { api } from '../../convex/_generated/api';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function SocialEntry({
  children,
  requireName = true,
  allowOffline = false,
}: {
  children: React.ReactNode;
  requireName?: boolean;
  allowOffline?: boolean;
  purpose?: 'privacy';
}) {
  const navigation = useAppNavigation();
  const { enabled, state, busy, connect, backend } = useSocial();
  const { t } = useTranslation();
  const me = useSocialQuery(api.people.me, {});
  const journal = useVisitJournal();
  const Panel = View;
  const panelClassName = 'gap-3 py-2';
  if (!enabled) return null;
  if (state?.status === 'recovery-required' && state.reason === 'deletion-requested')
    return (
      <Panel className={panelClassName}>
        <Text>{t('Deletion has started. This identity cannot share again.')}</Text>
        <Button variant="outline" onPress={() => navigation.open('/my-data')}>
          <Text>{t('View deletion progress')}</Text>
        </Button>
      </Panel>
    );
  if ((!backend || me.error) && allowOffline && !requireName && journal.ready)
    return (
      <View className="gap-4">
        <Text accessibilityRole="alert">{t('Offline · private history saved on this device')}</Text>
        {state?.status === 'unavailable' || state?.status === 'recovery-required' || me.error ? (
          <Button disabled={busy} variant="outline" onPress={() => void connect()}>
            <Text>{t('Retry connection')}</Text>
          </Button>
        ) : null}
        {children}
      </View>
    );
  if (!backend)
    return (
      <Panel className={panelClassName}>
        {state?.status === 'recovery-required' ? (
          <Text accessibilityRole="alert">
            {t('Restore access to continue. Your local plans are saved.')}
          </Text>
        ) : state?.status === 'unavailable' ? (
          <Text accessibilityRole="alert">
            {t('Social connection unavailable. Your saved plans remain available.')}
          </Text>
        ) : null}
        {state?.status === 'recovery-required' && (
          <Button variant="outline" onPress={() => navigation.open('/identity-settings')}>
            <Text>{t('Restore access')}</Text>
          </Button>
        )}
        {state?.status === 'recovery-required' || state?.status === 'unavailable' ? (
          <Button disabled={busy} onPress={() => void connect()}>
            <Text>{t('Retry connection')}</Text>
          </Button>
        ) : (
          <Text>{t('Loading…')}</Text>
        )}
      </Panel>
    );
  if (me.error)
    return (
      <Panel className={panelClassName}>
        <Text accessibilityRole="alert">{t(me.error)}</Text>
        <Button disabled={busy} onPress={() => void connect()}>
          <Text>{t('Retry connection')}</Text>
        </Button>
      </Panel>
    );
  if (!me.data) return <Text>{t('Loading…')}</Text>;
  if (requireName && !me.data.displayName)
    return (
      <Panel className={panelClassName}>
        <Button variant="outline" onPress={() => navigation.open('/account')}>
          <Text>{t('Add your name in Account')}</Text>
        </Button>
      </Panel>
    );
  return (
    <View className="gap-4">
      {me.data.sharingSuspended ? (
        <Text accessibilityRole="alert">
          {t('Sharing is suspended. Private history and privacy controls remain available.')}
        </Text>
      ) : null}
      {children}
    </View>
  );
}
