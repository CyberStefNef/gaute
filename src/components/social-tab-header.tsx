import { useTranslation } from '@/lib/language';
import { AppHeader, AccountButton } from './app-header';
import { InboxButton } from './inbox-button';
import { SocialGhost } from './social-ghost';

export function SocialTabHeader({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <AppHeader
      title={t(title)}
      action={
        <>
          <InboxButton />
          <SocialGhost />
          <AccountButton />
        </>
      }
    />
  );
}
