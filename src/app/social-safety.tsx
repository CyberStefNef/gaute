import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { SettingsSection } from '@/components/settings-section';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/lib/language';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import type { PersonReportInput } from '../../convex/socialSafetyModel';
const reasons = [
  ['abuse', 'Bullying or harassment'],
  ['hate', 'Hateful or threatening content'],
  ['impersonation', 'Impersonation'],
  ['spam', 'Spam'],
  ['other', 'Other concern'],
] as const;
export default function SocialSafety() {
  const { t } = useTranslation(),
    { eventId } = useLocalSearchParams<{ eventId?: string }>();
  return (
    <Screen>
      <ScreenHeader title={t('Safety and blocked people')} />
      <ScreenScroll>
        <SocialEntry requireName={false}>
          {eventId ? <ReportForm key={eventId} eventId={eventId as Id<'privateEvents'>} /> : null}
          <Blocks />
          <ReportReceipts />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function ReportForm({ eventId }: { eventId: Id<'privateEvents'> }) {
  const { backend } = useSocial(),
    { t } = useTranslation();
  const [reason, setReason] = useState<PersonReportInput['reason']>('abuse'),
    [details, setDetails] = useState(''),
    [pending, setPending] = useState<
      Omit<PersonReportInput, 'targetId'> & { eventId: Id<'privateEvents'> }
    >(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [sent, setSent] = useState(false);
  return (
    <SettingsSection title={t('Report a concern')}>
      <Text>{t('Only Gaute support can read this report.')}</Text>
      {sent ? (
        <Text accessibilityLiveRegion="polite">
          {t('Report received. You can still block or leave without waiting for review.')}
        </Text>
      ) : (
        <>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t('Report reason')}
            className="flex-row flex-wrap gap-2"
          >
            {reasons.map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={reason === value ? 'secondary' : 'outline'}
                disabled={busy || Boolean(pending)}
                accessibilityRole="radio"
                accessibilityState={{ checked: reason === value }}
                onPress={() => setReason(value)}
              >
                <Text>{t(label)}</Text>
              </Button>
            ))}
          </View>
          <Input
            accessibilityLabel={t('Report details · optional')}
            placeholder={t('Report details · optional')}
            value={details}
            onChangeText={setDetails}
            editable={!pending}
            multiline
            maxLength={1000}
          />
          <Button
            disabled={busy}
            onPress={() => {
              if (!backend) return;
              const input = pending || {
                operationId: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`,
                eventId,
                reason,
                details,
              };
              setPending(input);
              setBusy(true);
              setError('');
              void backend
                .mutation(api.socialSafety.reportEvent, input)
                .then(() => setSent(true))
                .catch((value) => setError(value.message))
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t(pending ? 'Retry report' : 'Send report')}</Text>
          </Button>
        </>
      )}
      {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
    </SettingsSection>
  );
}
function Blocks() {
  const { backend } = useSocial(),
    { t } = useTranslation();
  const [cursor, setCursor] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const blocks = useSocialQuery(api.socialSafety.blocks, {
    paginationOpts: { numItems: 30, cursor },
  });
  return (
    <SettingsSection title={t('Blocked people')} separated={false}>
      {blocks.data?.page.length ? (
        <Text className="text-sm text-muted-foreground">
          {t('Unblocking does not add them as a friend again.')}
        </Text>
      ) : null}
      {blocks.data === undefined && !blocks.error ? (
        <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
      ) : blocks.data?.page.length === 0 ? (
        <Text>{t('No blocked people.')}</Text>
      ) : null}
      {error || blocks.error ? (
        <Text accessibilityRole="alert">{t(error || blocks.error)}</Text>
      ) : null}
      {blocks.data?.page.map((row) => (
        <View key={row.personId} className="gap-2 border-t border-border pt-2">
          <Text>{row.label || t('Blocked person')}</Text>
          <Button
            size="sm"
            className="self-start"
            variant="ghost"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              setError('');
              void backend!
                .mutation(api.social.setBlock, { otherId: row.personId, blocked: false })
                .catch((value) => setError(value.message))
                .finally(() => setBusy(false));
            }}
          >
            <Text>{t('Unblock')}</Text>
          </Button>
        </View>
      ))}
      {cursor ? (
        <Button variant="ghost" onPress={() => setCursor(null)}>
          <Text>{t('First page')}</Text>
        </Button>
      ) : null}
      {blocks.data && !blocks.data.isDone ? (
        <Button variant="outline" onPress={() => setCursor(blocks.data!.continueCursor)}>
          <Text>{t('More blocked people')}</Text>
        </Button>
      ) : null}
    </SettingsSection>
  );
}
function ReportReceipts() {
  const { t, locale } = useTranslation(),
    reports = useSocialQuery(api.socialSafety.reports, {});
  if (!reports.error && !reports.data?.length) return null;
  return (
    <SettingsSection title={t('Your reports')}>
      {reports.error ? <Text accessibilityRole="alert">{t(reports.error)}</Text> : null}
      {reports.data?.length === 0 ? <Text>{t('No reports submitted.')}</Text> : null}
      {reports.data?.map((report) => (
        <Text key={report.id}>
          {new Date(report.createdAt).toLocaleString(locale)} ·{' '}
          {t(report.status === 'open' ? 'Awaiting review' : 'Reviewed')}
        </Text>
      ))}
    </SettingsSection>
  );
}
