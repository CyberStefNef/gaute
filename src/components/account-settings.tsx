import { useShallow } from 'zustand/react/shallow';
import { CurrencySettings } from '@/components/currency-settings';
import { useTranslation } from '@/lib/language';
import React, { useState } from 'react';
import { Linking, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import Constants from 'expo-constants';
import Download from 'lucide-react-native/icons/download';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { Card } from '@/components/ui/card';
import { AnalyticsSettings } from '@/lib/analytics';
import { useAppTheme } from '@/lib/appearance';
import { useStore } from '@/lib/store';
import { appUpdateInfo, checkAppUpdate } from '@/lib/app-updates';
import { restartAfterSaving } from '@/lib/update-controller';
import { PLAY_TESTING_URL } from '@/lib/native-release';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { VenueVisibilitySettings } from '@/components/venue-visibility-settings';
import { AndroidUpgradeActions } from './android-upgrade-actions';

export function AccountSettings() {
  const {
    t,
    preference: language,
    setPreference: setLanguage,
    error: languageError,
  } = useTranslation();
  const { colors, preference, setPreference } = useAppTheme();
  const { prepareForRestart } = useStore(
    useShallow((state) => ({ prepareForRestart: state.prepareForRestart })),
  );
  const version = appUpdateInfo.version || Constants.expoConfig?.version || '1.1.2';
  const { isUpdatePending, isDownloading, isChecking, checkError, downloadError } =
    Updates.useUpdates();
  const backgroundError = checkError || downloadError;
  const [updating, setUpdating] = useState(false),
    [status, setStatus] = useState(''),
    [downloaded, setDownloaded] = useState(false),
    [nativeUpgrade, setNativeUpgrade] = useState(false);
  async function check() {
    if (__DEV__ || Platform.OS === 'web' || !Updates.isEnabled) {
      setStatus('App updates are unavailable in this version.');
      return;
    }
    setUpdating(true);
    try {
      const result = await checkAppUpdate();
      setNativeUpgrade(result === 'native');
      setDownloaded(result === 'ready' || result === 'rollback');
      if (result === 'native') {
        setStatus('Install the latest Android app to get new features and data.');
      } else if (result === 'downloading') {
        setStatus('Downloading update…');
      } else if (result === 'failed') {
        setStatus('The latest update could not start. Please contact support.');
      } else if (result === 'unavailable') {
        setStatus('Update could not be downloaded. Check your connection and try again.');
      } else if (result !== 'current') {
        setStatus('Update ready.');
      } else setStatus('Up to date.');
    } catch {
      setStatus('Updates unavailable. Check your connection and try again.');
    } finally {
      setUpdating(false);
    }
  }
  async function restart() {
    setUpdating(true);
    try {
      await restartAfterSaving(prepareForRestart, Updates.reloadAsync);
    } catch {
      setStatus('Could not restart. Try again.');
    } finally {
      setUpdating(false);
    }
  }
  return (
    <>
      <CurrencySettings />
      <VenueVisibilitySettings />
      <Card className="mt-5 gap-3 p-5">
        <Text className="text-lg font-bold">{t('Language')}</Text>
        <ToggleGroup
          type="single"
          variant="outline"
          size="lg"
          value={language}
          onValueChange={(value) => {
            if (value === 'system' || value === 'en' || value === 'nb') setLanguage(value);
          }}
          accessibilityLabel="Language / Språk"
          className="w-full"
        >
          <ToggleGroupItem
            value="system"
            isFirst
            className="min-h-12 flex-[2] px-2"
            accessibilityLabel={t('Device country')}
          >
            <Text>{t('Device country')}</Text>
          </ToggleGroupItem>
          <ToggleGroupItem value="nb" className="min-h-12 flex-1" accessibilityLabel="Norsk bokmål">
            <Text>Norsk</Text>
          </ToggleGroupItem>
          <ToggleGroupItem
            value="en"
            isLast
            className="min-h-12 flex-1"
            accessibilityLabel="English"
          >
            <Text>English</Text>
          </ToggleGroupItem>
        </ToggleGroup>
        {!!languageError && (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t(languageError)}
          </Text>
        )}
      </Card>
      <Card className="mt-5 gap-3 p-5">
        <Text className="text-lg font-bold">{t('Appearance')}</Text>
        <ToggleGroup
          type="single"
          variant="outline"
          size="lg"
          value={preference}
          onValueChange={(value) => {
            if (value === 'system' || value === 'light' || value === 'dark') setPreference(value);
          }}
          accessibilityLabel={t('Appearance')}
          className="w-full"
        >
          <ToggleGroupItem
            value="system"
            isFirst
            className="min-h-12 flex-1"
            accessibilityLabel={t('System theme')}
          >
            <Text>{t('System')}</Text>
          </ToggleGroupItem>
          <ToggleGroupItem
            value="light"
            className="min-h-12 flex-1"
            accessibilityLabel={t('Light theme')}
          >
            <Text>{t('Light')}</Text>
          </ToggleGroupItem>
          <ToggleGroupItem
            value="dark"
            isLast
            className="min-h-12 flex-1"
            accessibilityLabel={t('Dark theme')}
          >
            <Text>{t('Dark')}</Text>
          </ToggleGroupItem>
        </ToggleGroup>
      </Card>
      {Platform.OS === 'web' ? (
        <Card className="mt-4 gap-0 p-5">
          <Text className="text-lg font-bold">{t('Android app')}</Text>
          <Button
            variant="outline"
            className="mt-4"
            onPress={() => void Linking.openURL(PLAY_TESTING_URL)}
          >
            <Download size={16} color={colors.primary} />
            <Text>Google Play</Text>
          </Button>
        </Card>
      ) : (
        <Card className="mt-4 gap-0 p-5">
          <Text className="text-lg font-bold">{t('App updates')}</Text>
          <Button
            variant="outline"
            className="mt-4"
            disabled={updating || isChecking || isDownloading}
            onPress={() => void check()}
          >
            <Download size={16} color={colors.primary} />
            <Text>
              {isDownloading
                ? t('Downloading update…')
                : updating || isChecking
                  ? t('Checking…')
                  : t('Check for update')}
            </Text>
          </Button>
          {(isUpdatePending || isDownloading || backgroundError || !!status) && (
            <Text className="mt-3 text-sm">
              {t(
                nativeUpgrade
                  ? status
                  : isUpdatePending
                    ? 'Update ready.'
                    : isDownloading
                      ? 'Downloading update…'
                      : backgroundError
                        ? 'Updates unavailable. Check your connection and try again.'
                        : status,
              )}
            </Text>
          )}
          {nativeUpgrade && <AndroidUpgradeActions />}
          {!nativeUpgrade && (downloaded || isUpdatePending) && (
            <Button className="mt-3" disabled={updating} onPress={() => void restart()}>
              <Text>{t('Restart to update')}</Text>
            </Button>
          )}
          <Text selectable className="mt-4 text-xs text-muted-foreground">
            {t('Build')}: {appUpdateInfo.build || '—'} ·{' '}
            {t(appUpdateInfo.embedded ? 'Built-in version' : 'Downloaded version')}
          </Text>
          <Text selectable className="mt-1 text-xs text-muted-foreground">
            {t('Runtime')}: {appUpdateInfo.runtime || '—'}
          </Text>
          <Text selectable className="mt-1 text-xs text-muted-foreground">
            {t('Running update')}: {appUpdateInfo.updateId || '—'}
          </Text>
          {!!appUpdateInfo.emergencyReason && (
            <Text selectable accessibilityRole="alert" className="mt-2 text-xs text-destructive">
              {t('Update recovery')}: {appUpdateInfo.emergencyReason}
            </Text>
          )}
        </Card>
      )}
      <AnalyticsSettings />
      <Card className="mt-4 gap-0 p-5">
        <Text className="text-lg font-bold">{t('Privacy & support')}</Text>
        <Button
          variant="outline"
          className="mt-4"
          onPress={() => void Linking.openURL(SHARED_BASE_URL + '/privacy.html')}
        >
          <Text>{t('Privacy policy')}</Text>
        </Button>
        <Button
          variant="outline"
          className="mt-3"
          onPress={() => void Linking.openURL('mailto:stef.mue02@gmail.com')}
        >
          <Text>{t('Contact support')}</Text>
        </Button>
      </Card>
      <Text className="mt-6 text-xs text-muted-foreground">Gaute · v{version}</Text>
    </>
  );
}
