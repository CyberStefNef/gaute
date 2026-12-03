import { useState } from 'react';
import { View } from 'react-native';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import Plus from 'lucide-react-native/icons/plus';
import { useTranslation } from '@/lib/language';
import { useSocialQuery } from '@/lib/social-context';
import { useNow } from '@/lib/use-now';
import { localCalendarDate, planCalendarDates } from '@/lib/plan-calendar';
import { planWhenLabel } from '@/lib/event-display';
import { EmptyNote, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { MenuListItem } from '@/components/ui/menu-list';
import { Calendar } from '@/components/ui/calendar';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { api } from '../../convex/_generated/api';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function PlanCalendar() {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const calendarStatus = useSocialQuery(api.calendarConsent.status, {});
  // Offer sync only where it can work, or where a connection needs managing.
  const syncAvailable =
    !!calendarStatus.data &&
    (calendarStatus.data.googleAvailable || calendarStatus.data.connections.length > 0);
  return (
    <Screen>
      <ScreenHeader
        title={t('Calendar')}
        fallback="/community?section=activity"
        action={
          <>
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('New plan')}
              onPress={() => navigation.open('/ask-friends')}
            >
              <Icon as={Plus} size={22} />
            </Button>
            {syncAvailable && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" accessibilityLabel={t('Calendar options')}>
                    <Icon as={Ellipsis} size={22} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onPress={() => navigation.open('/calendar-settings')}>
                    <Text>{t('Calendar sync')}</Text>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      <ScreenScroll>
        <SocialEntry requireName={false}>
          <CalendarPlans />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function CalendarPlans() {
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation();
  const now = useNow();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = localCalendarDate(now.getTime(), timeZone);
  const [date, setDate] = useState(today),
    [month, setMonth] = useState(today.slice(0, 7));
  const upcoming = useSocialQuery(api.events.upcoming, {});
  const events = upcoming.data?.filter((event) => event.endsAt > now.getTime());
  const dates = events?.flatMap((event) => planCalendarDates(event.when, timeZone)) ?? [];
  const selected = events?.filter((event) =>
    planCalendarDates(event.when, timeZone).includes(date),
  );
  const minimum = [today, ...dates].sort()[0];
  return (
    <View className="gap-5">
      <Calendar
        value={date}
        month={month}
        onChange={(next) => {
          setDate(next);
          setMonth(next.slice(0, 7));
        }}
        onMonthChange={setMonth}
        markedDates={dates}
        minDate={minimum}
      />
      <View className="gap-2 border-t border-border pt-4">
        <Text accessibilityRole="header" className="font-semibold">
          {new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format(
            new Date(date + 'T12:00:00Z'),
          )}
        </Text>
        {upcoming.error ? (
          <Text accessibilityRole="alert">{t(upcoming.error)}</Text>
        ) : selected === undefined ? (
          <Text>{t('Loading…')}</Text>
        ) : !selected.length ? (
          <EmptyNote>{t('No plans on this date.')}</EmptyNote>
        ) : (
          selected.map((event) => (
            <MenuListItem
              divider

              key={event.id}
              title={event.title}
              description={
                planWhenLabel(event.when, locale, now.getTime(), timeZone, t) +
                (event.state === 'cancelled' ? ` · ${t('Plan cancelled')}` : '')
              }
              onPress={() => navigation.open({ pathname: '/event/[id]', params: { id: event.id } })}
            />
          ))
        )}
      </View>
    </View>
  );
}
