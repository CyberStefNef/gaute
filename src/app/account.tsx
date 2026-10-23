import { useAppNavigation } from '@/lib/use-app-navigation';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import UserRound from 'lucide-react-native/icons/user-round';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useProfile } from '@/lib/profile';
import { useGaute } from '@/lib/gaute-context';
import { useCompanionSurface } from '@gaute/companion-engine/react-native';

export default function Account() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const gaute = useGaute();
  const profileIcon = useCompanionSurface({ scope: '/account', label: t('Your profile') });
  const { colors } = useAppTheme();
  const { profile, saveName, error: profileError } = useProfile();
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [lastProfile, setLastProfile] = useState(profile);
  const name = draft ?? profile.displayName;
  const changed = name.trim() !== profile.displayName;
  // Settings can delete the profile while Account remains in the stack.
  if (lastProfile !== profile) {
    setLastProfile(profile);
    if (!profile.displayName) {
      setDraft(undefined);
      setSaved(false);
      setError('');
    }
  }
  useEffect(() => {
    let alive = true;
    // The stack transition can still be moving during its first layout.
    const timer = setTimeout(
      () =>
        profileIcon.current?.measureInWindow((x, y, width, height) => {
          if (alive)
            gaute.setProfileIcon({ left: x, right: x + width, top: y, bottom: y + height });
        }),
      380,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [gaute, profileIcon]);
  async function save() {
    if (busy || !changed || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await saveName(name);
      setDraft(undefined);
      setSaved(true);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Your name couldn’t be saved. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <ScreenHeader title={t('Account')} />
      <ScreenScroll>
        <Card className="gap-4 p-5">
          <View className="flex-row items-center gap-3">
            <View
              ref={profileIcon}
              collapsable={false}
              onLayout={() =>
                profileIcon.current?.measureInWindow((x, y, width, height) => {
                  gaute.setProfileIcon({ left: x, right: x + width, top: y, bottom: y + height });
                })
              }
              className="h-14 w-14 items-center justify-center rounded-full bg-secondary"
            >
              <UserRound size={27} color={colors.primary} />
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-xl font-bold" numberOfLines={2}>
                {profile.displayName || t('Your profile')}
              </Text>
              <Text className="text-sm text-muted-foreground">{t('On this device')}</Text>
            </View>
          </View>
          <View className="gap-2">
            <Label htmlFor="account-name">{t('Your name')}</Label>
            <Input
              nativeID="account-name"
              accessibilityLabel={t('Your name')}
              value={name}
              onChangeText={(value) => {
                setDraft(value);
                setSaved(false);
                setError('');
              }}
              placeholder={t('How friends know you')}
              maxLength={40}
              autoComplete="name"
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="done"
              editable={!busy}
              onSubmitEditing={() => void save()}
            />
            <Text className="text-xs leading-5 text-muted-foreground">
              {t('Used when you create or join a group.')}
            </Text>
          </View>
          <Button disabled={busy || !changed || !name.trim()} onPress={() => void save()}>
            <Text>{t(busy ? 'Saving…' : 'Save name')}</Text>
          </Button>
          {saved && (
            <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
              {t('Name saved')}
            </Text>
          )}
          {!!(error || profileError) && (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {t(error || profileError)}
            </Text>
          )}
        </Card>
        <Button variant="outline" className="mt-4" onPress={() => appNavigation.open('/settings')}>
          <Text>{t('Settings')}</Text>
        </Button>
      </ScreenScroll>
    </Screen>
  );
}
