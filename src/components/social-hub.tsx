import { GroupFriendInvitations } from './group-friend-invites';
import { EmptyNote } from './screen';
import { useShallow } from 'zustand/react/shallow';
import { planWhenLabel } from '@/lib/event-display';
import Plus from 'lucide-react-native/icons/plus';
import Inbox from 'lucide-react-native/icons/inbox';
import CalendarDays from 'lucide-react-native/icons/calendar-days';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from './ui/dropdown-menu';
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

export function SocialHub() {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <Text accessibilityRole="header" className="min-w-0 flex-1 text-lg font-semibold">
          {t('Plans')}
        </Text>
        <Button variant="ghost" size="sm" onPress={() => navigation.open('/ask-friends')}>
          <Plus size={16} color={colors.primary} />
          <Text>{t('New plan')}</Text>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" accessibilityLabel={t('Plan options')}>
              <Ellipsis size={22} color={colors.mutedForeground} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem
              accessibilityLabel={t('Invitations and updates')}
              onPress={() => navigation.open('/social-inbox')}
            >
              <Inbox size={20} color={colors.primary} />
              <Text>{t('Inbox')}</Text>
            </DropdownMenuItem>
            <DropdownMenuItem
              accessibilityLabel={t('Calendar')}
              onPress={() => navigation.open('/calendar')}
            >
              <CalendarDays size={20} color={colors.primary} />
              <Text>{t('Calendar')}</Text>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </View>
      <SocialEntry requireName={false}>
        <GroupFriendInvitations />
        <PlanningHub />
        <GroupEventInvitations />
      </SocialEntry>
    </View>
  );
}
function PlanningHub() {
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const upcoming = useSocialQuery(api.events.upcoming, {});
  const now = useNow();
  const [deviceZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const events = upcoming.data?.filter((event) => event.endsAt > now.getTime());
  return (
    <View className="min-h-12">
      {upcoming.error ? (
        <Text accessibilityRole="alert">{t(upcoming.error)}</Text>
      ) : !events ? (
        <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
      ) : events.length === 0 ? (
        <EmptyNote>{t('No upcoming plans.')}</EmptyNote>
      ) : (
        events.map((event) => (
          <Button
            key={event.id}
            variant="ghost"
            className="justify-between rounded-none border-b border-border px-0 py-3"
            onPress={() => navigation.open({ pathname: '/event/[id]', params: { id: event.id } })}
          >
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-left font-semibold">{event.title}</Text>
              <Text className="text-left text-xs text-muted-foreground">
                {planWhenLabel(event.when, locale, now.getTime(), deviceZone, t)}
                {event.state === 'cancelled' ? ` · ${t('Plan cancelled')}` : ''}
              </Text>
              {event.needsReconfirmation ? (
                <Text className="text-left text-xs text-primary">{t('Reconfirm your reply')}</Text>
              ) : null}
            </View>
            <ChevronRight size={18} color={colors.primary} />
          </Button>
        ))
      )}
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
