import { useAppNavigation } from '@/lib/use-app-navigation';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import UserRound from 'lucide-react-native/icons/user-round';
import MapPin from 'lucide-react-native/icons/map-pin';
import Settings from 'lucide-react-native/icons/settings';
import Pencil from 'lucide-react-native/icons/pencil';
import Check from 'lucide-react-native/icons/check';
import X from 'lucide-react-native/icons/x';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { MenuList, MenuListItem } from '@/components/ui/menu-list';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useAccountName } from '@/lib/use-account-name';
import { LOCAL_NAME_PENDING } from '@/lib/account-name';
import { useGaute } from '@/lib/gaute-context';
import { useCompanionSurface } from '@gaute/companion-engine/react-native';

export default function Account() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const gaute = useGaute();
  const profileIcon = useCompanionSurface({ scope: '/account', label: t('Your profile') });
  const { colors } = useAppTheme();
  const {
    displayName,
    pendingName,
    owner,
    ready,
    saveName,
    error: profileError,
    needsGroupUpdate,
  } = useAccountName();
  const scope = owner ?? 'local';
  const [draft, setDraft] = useState<{ scope: string; value: string }>();
  const [editingScope, setEditingScope] = useState<string>();
  const needsName = ready && !displayName;
  const editing = editingScope === scope || needsName;
  const [busy, setBusy] = useState(false);
  const [savedScope, setSavedScope] = useState<string>();
  const [failure, setFailure] = useState<{ scope: string; message: string }>();
  const error = failure?.scope === scope ? failure.message : '';
  const saved = savedScope === scope;
  const name = draft?.scope === scope ? draft.value : (pendingName ?? displayName);
  const changed = name.trim() !== displayName || pendingName !== undefined || needsGroupUpdate;
  const [lastDisplayName, setLastDisplayName] = useState(displayName);
  // Settings can delete the profile while Account remains in the stack.
  if (lastDisplayName !== displayName) {
    setLastDisplayName(displayName);
    if (!displayName) {
      setDraft(undefined);
      setSavedScope(undefined);
      setFailure(undefined);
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
    if (!ready || busy || (!changed && !error) || !name.trim()) return;
    setBusy(true);
    setEditingScope(scope);
    setFailure(undefined);
    try {
      const result = await saveName(name);
      setDraft(undefined);
      setSavedScope(result.localOnly ? undefined : scope);
      setEditingScope(undefined);
    } catch (failure) {
      setFailure({
        scope,
        message:
          failure instanceof Error ? failure.message : 'Your name couldn’t be saved. Try again.',
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <ScreenHeader title={t('Account')} />
      <ScreenScroll>
        <Card className="gap-3 p-4">
          <View className="flex-row items-center gap-3">
            <View
              ref={profileIcon}
              collapsable={false}
              onLayout={() =>
                profileIcon.current?.measureInWindow((x, y, width, height) => {
                  gaute.setProfileIcon({ left: x, right: x + width, top: y, bottom: y + height });
                })
              }
              className="h-11 w-11 items-center justify-center rounded-full bg-secondary"
            >
              <UserRound size={23} color={colors.primary} />
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-lg font-semibold" numberOfLines={2}>
                {displayName || t('Your profile')}
              </Text>
            </View>
            {!needsName ? (
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel={t(editing ? 'Cancel name change' : 'Edit name')}
                accessibilityState={{ expanded: editing }}
                disabled={busy || !ready}
                onPress={() => {
                  setEditingScope(editing ? undefined : scope);
                  setDraft(undefined);
                  setFailure(undefined);
                  setSavedScope(undefined);
                }}
              >
                {editing ? (
                  <X size={20} color={colors.foreground} />
                ) : (
                  <Pencil size={20} color={colors.foreground} />
                )}
              </Button>
            ) : (
              <View className="h-11 w-11" />
            )}
          </View>
          {editing && (
            <View className="flex-row items-center gap-2">
              <Input
                className="min-w-0 flex-1"
                nativeID="account-name"
                accessibilityLabel={t('Your name')}
                value={name}
                onChangeText={(value) => {
                  setDraft({ scope, value });
                  setSavedScope(undefined);
                  setFailure(undefined);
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
              <Button
                size="icon"
                accessibilityLabel={t(busy ? 'Saving…' : 'Save name')}
                disabled={!ready || busy || (!changed && !error) || !name.trim()}
                onPress={() => void save()}
              >
                <Check size={20} color={colors.primaryForeground} />
              </Button>
            </View>
          )}
          {pendingName !== undefined && (
            <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
              {t(LOCAL_NAME_PENDING)}
            </Text>
          )}
          {!ready && !profileError && (
            <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
          )}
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
        <MenuList className="mt-4">
          <MenuListItem
            title={t('My places')}
            icon={<MapPin size={20} color={colors.foreground} />}
            onPress={() =>
              appNavigation.open({ pathname: '/social-map', params: { mode: 'mine' } })
            }
          />
          <Separator />
          <MenuListItem
            title={t('Settings')}
            icon={<Settings size={20} color={colors.foreground} />}
            onPress={() => appNavigation.open('/settings')}
          />
        </MenuList>
      </ScreenScroll>
    </Screen>
  );
}
