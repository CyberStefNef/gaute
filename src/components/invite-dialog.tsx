import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import Eye from 'lucide-react-native/icons/eye';
import Check from 'lucide-react-native/icons/check';
import Share2 from 'lucide-react-native/icons/share-2';
import Users from 'lucide-react-native/icons/users';
import X from 'lucide-react-native/icons/x';
import { shareLink } from '@/lib/link-actions';
import { useLocalUsage } from '@/lib/local-usage';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function InviteDialog({
  invite,
  readonly,
  busy,
  error: preparationError,
  onChoose,
  onClose,
}: {
  invite?: { url: string; view: boolean };
  readonly: boolean;
  busy: boolean;
  error: string;
  onChoose: (view: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const size = Math.max(120, Math.min(320, width - 96));
  const usage = useLocalUsage();
  const [sharing, setSharing] = useState(false);
  const [fallback, setFallback] = useState<{ url: string; copied: boolean }>();
  const copied = fallback?.url === invite?.url && fallback?.copied;

  async function share() {
    if (!invite || sharing) return;
    const url = invite.url;
    setSharing(true);
    setFallback(undefined);
    try {
      try {
        if (await shareLink(url)) return;
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return;
      }
      usage.record('share_fallback');
      try {
        if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
          await navigator.clipboard.writeText(url);
          setFallback({ url, copied: true });
          return;
        }
      } catch {
        // The same action still exposes a selectable link when copying is denied.
      }
      setFallback({ url, copied: false });
    } finally {
      setSharing(false);
    }
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider>
        <SafeAreaView className="flex-1 bg-card">
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'center',
              padding: 16,
            }}
          >
            <View className="w-full max-w-sm self-center gap-4">
              <View className="flex-row items-center justify-between">
                <Text accessibilityRole="header" className="text-2xl font-bold">
                  {t('Invite')}
                </Text>
                <Button
                  variant="ghost"
                  size="icon"
                  accessibilityLabel={t('Close')}
                  onPress={onClose}
                >
                  <X size={22} color={colors.primary} />
                </Button>
              </View>
              {busy ? (
                <View className="items-center gap-3 py-8">
                  <ActivityIndicator color={colors.primary} />
                  <Text accessibilityLiveRegion="polite">{t('Preparing invite…')}</Text>
                </View>
              ) : !invite ? (
                <>
                  <Button onPress={() => onChoose(readonly)}>
                    <Text>{t('Try again')}</Text>
                  </Button>
                </>
              ) : (
                <>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-lg font-semibold">
                      {invite.view ? t('View only') : t('Join group')}
                    </Text>
                    {!readonly && (
                      <Button
                        variant="outline"
                        size="sm"
                        onPress={() => {
                          setFallback(undefined);
                          onChoose(!invite.view);
                        }}
                      >
                        {invite.view ? (
                          <Users size={16} color={colors.primary} />
                        ) : (
                          <Eye size={16} color={colors.primary} />
                        )}
                        <Text>{invite.view ? t('Join group') : t('View only')}</Text>
                      </Button>
                    )}
                  </View>
                  <View
                    accessible
                    accessibilityRole="image"
                    accessibilityLabel={t('Invite QR code with Gaute logo · %{v0}', {
                      v0: invite.view ? t('View only') : t('Join group'),
                    })}
                    className="self-center rounded-xl bg-white p-2"
                  >
                    <QRCode
                      value={invite.url}
                      size={size}
                      color="#000000"
                      backgroundColor="#FFFFFF"
                      quietZone={24}
                      ecl="H"
                      logo={require('../../assets/icon.png')}
                      logoSize={size * 0.16}
                      logoMargin={4}
                      logoBackgroundColor="#FFFFFF"
                    />
                  </View>
                  <Text className="text-center text-base font-medium">
                    {t('Scan with your phone’s camera')}
                  </Text>
                  <Button disabled={sharing} onPress={() => void share()}>
                    {copied ? (
                      <Check size={18} color={colors.primaryForeground} />
                    ) : (
                      <Share2 size={18} color={colors.primaryForeground} />
                    )}
                    <Text>{sharing ? t('Opening…') : copied ? t('Copied') : t('Share link')}</Text>
                  </Button>
                  {copied && (
                    <Text
                      accessibilityLiveRegion="polite"
                      className="text-center text-sm text-muted-foreground"
                    >
                      {t('Link copied.')}
                    </Text>
                  )}
                  {fallback?.url === invite.url && !fallback.copied && (
                    <View className="gap-2">
                      <Text
                        accessibilityLiveRegion="polite"
                        className="text-sm text-muted-foreground"
                      >
                        {t('Select and copy the link below.')}
                      </Text>
                      <Text selectable className="text-sm leading-5">
                        {invite.url}
                      </Text>
                    </View>
                  )}
                </>
              )}
              {!!preparationError && !busy && (
                <Text accessibilityRole="alert" className="text-sm text-destructive">
                  {t(preparationError)}
                </Text>
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
