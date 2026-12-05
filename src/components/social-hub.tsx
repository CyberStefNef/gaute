import { PendingInvitationsNotice } from './group-friend-invites';
import { ActivityFeed } from './activity-feed';
import { useShallow } from 'zustand/react/shallow';
import { planWhenLabel } from '@/lib/event-display';
import Plus from 'lucide-react-native/icons/plus';
import CalendarDays from 'lucide-react-native/icons/calendar-days';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { useAppTheme } from '@/lib/appearance';
import { useState } from 'react';
import { useStore } from '@/lib/store';
import { View } from 'react-native';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { useNow } from '@/lib/use-now';
import { api } from '../../convex/_generated/api';
import { SocialEntry } from './social-entry';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';
import { useAppNavigation } from '@/lib/use-app-navigation';

/** Community's Activity section: plans ahead first, then what friends shared. */
export function SocialHub() {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  return (
    <View>
      {/* Named tools, in the same quiet row Friends uses for its tools. */}
      <View className="flex-row items-center gap-4">
        <Button
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 gap-2 px-0"
          onPress={() => navigation.open('/ask-friends')}
        >
          <Plus size={18} color={colors.mutedForeground} />
          <Text>{t('New plan')}</Text>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 gap-2 px-0"
          onPress={() => navigation.open('/calendar')}
        >
          <CalendarDays size={18} color={colors.mutedForeground} />
          <Text>{t('Calendar')}</Text>
        </Button>
      </View>
      <SocialEntry requireName={false}>
        <PendingInvitationsNotice />
        <GroupEventInvitations />
        <Timeline />
      </SocialEntry>
    </View>
  );
}
function Timeline() {
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const upcoming = useSocialQuery(api.events.upcoming, {});
  const now = useNow();
  const [deviceZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const events = upcoming.data?.filter((event) => event.endsAt > now.getTime()) ?? [];
  // Loading must not look like an empty section.
  if (!upcoming.data && !upcoming.error)
    return <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>;
  return (
    <View>
      {upcoming.error ? <Text accessibilityRole="alert">{t(upcoming.error)}</Text> : null}
      {events.map((event) => (
        <Button
          key={event.id}
          variant="ghost"
          className="justify-start gap-3 rounded-none border-b border-border bg-transparent px-0 py-3"
          onPress={() =>
            navigation.open({
              pathname: '/event/[id]',
              params: { id: event.id },
            })
          }
        >
          <View className="h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary">
            <CalendarDays size={18} color={colors.primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="text-left font-semibold">
              {event.title}
            </Text>
            <Text className="text-left text-xs text-muted-foreground">
              {planWhenLabel(event.when, locale, now.getTime(), deviceZone, t)}
              {event.state === 'cancelled' ? ` · ${t('Plan cancelled')}` : ''}
            </Text>
            {event.needsReconfirmation ? (
              <Text className="text-left text-xs text-primary">{t('Reconfirm your reply')}</Text>
            ) : null}
          </View>
          <ChevronRight size={18} color={colors.mutedForeground} />
        </Button>
      ))}
      {/* With plans listed, an empty feed needs no message of its own. */}
      <ActivityFeed quiet={events.length > 0} />
    </View>
  );
}

function GroupEventInvitations() {
  const navigation = useAppNavigation();
  const store = useStore(
      useShallow((state) => ({
        currentGroupProof: state.currentGroupProof,
      })),
    ),
    { backend } = useSocial(),
    { t } = useTranslation();
  let proof: { token: string; memberToken: string } | undefined;
  try {
    proof = store.currentGroupProof();
  } catch {
    /* An editable group is required. */
  }
  const invites = useSocialQuery(
    api.events.groupInvitations,
    proof ?? { token: '', memberToken: '' },
    Boolean(proof),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  if (!invites.data?.length && !error) return null;
  return (
    <SocialEntry>
      <Card className="gap-3 p-4">
        <Text>{t('Group invitations')}</Text>
        {invites.data?.map((invite) => (
          <Button
            key={invite.id}
            disabled={busy}
            onPress={() => {
              if (!backend || !proof) return;
              setBusy(true);
              setError('');
              void backend
                .mutation(api.events.claimGroupInvitation, {
                  ...proof,
                  id: invite.id,
                  confirm: true,
                })
                .then((id) => navigation.open({ pathname: '/event/[id]', params: { id } }))
                .catch((value) => setError(value.message))
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Open invitation')}</Text>
          </Button>
        ))}
        {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
      </Card>
    </SocialEntry>
  );
}
