import { useAppNavigation } from '@/lib/use-app-navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { scannedInviteTarget } from '@/lib/scan-invite';
import { Button } from './ui/button';
import { Input } from './ui/input';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import { Text } from './ui/text';

export function InviteScanner() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const [permission, requestPermission, refreshPermission] = useCameraPermissions();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [cameraKey, setCameraKey] = useState(0);
  const [focused, setFocused] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [invite, setInvite] = useState('');
  const [requesting, setRequesting] = useState(false);
  const requested = useRef(false);
  const [promptAttempted, setPromptAttempted] = useState(false);
  const [scanning, setScanning] = useState(true);
  const locked = useRef(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => {
        setFocused(false);
        setReady(false);
      };
    }, []),
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
      if (state === 'active') void refreshPermission().catch(() => {});
    });
    return () => subscription.remove();
  }, [refreshPermission]);
  useEffect(() => {
    if (
      !focused ||
      !foreground ||
      !permission ||
      permission.granted ||
      !permission.canAskAgain ||
      requested.current
    )
      return;
    requested.current = true;
    setPromptAttempted(true);
    setRequesting(true);
    void requestPermission()
      .catch(() => setError('Camera access is unavailable. You can paste an invite link instead.'))
      .finally(() => setRequesting(false));
  }, [focused, foreground, permission, requestPermission]);
  async function allowCamera() {
    setRequesting(true);
    setError('');
    try {
      await requestPermission();
    } catch {
      setError('Camera access is unavailable. You can paste an invite link instead.');
    } finally {
      setRequesting(false);
    }
  }
  function retry() {
    setCameraKey((key) => key + 1);
    setReady(false);
    locked.current = false;
    setScanning(true);
    setError('');
  }
  return (
    <View className="min-h-0 flex-1 gap-4 p-4">
      {!permission ||
      requesting ||
      (!permission.granted && permission.canAskAgain && !promptAttempted) ? (
        <ActivityIndicator color={colors.primary} />
      ) : !permission.granted ? (
        <View className="gap-3">
          <Text>{t('Camera access is off.')}</Text>
          <Button
            onPress={() => {
              if (permission.canAskAgain) void allowCamera();
              else
                void Linking.openSettings().catch(() =>
                  setError('Open device settings to allow camera access.'),
                );
            }}
          >
            <Text>{t(permission.canAskAgain ? 'Try again' : 'Open settings')}</Text>
          </Button>
        </View>
      ) : (
        focused &&
        foreground && (
          <View className="min-h-48 flex-1 overflow-hidden rounded-xl bg-black">
            <CameraView
              key={cameraKey}
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onCameraReady={() => setReady(true)}
              onMountError={() => {
                setError('Camera access is unavailable. You can paste an invite link instead.');
                setScanning(false);
              }}
              onBarcodeScanned={
                scanning
                  ? ({ data }) => {
                      if (locked.current) return;
                      locked.current = true;
                      setScanning(false);
                      try {
                        appNavigation.open(scannedInviteTarget(data), 'replace');
                      } catch {
                        setError('This QR code is not a Gaute group invite.');
                      }
                    }
                  : undefined
              }
            />
            {!ready && scanning && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ActivityIndicator color="white" />
              </View>
            )}
          </View>
        )
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
      {!scanning && !!permission?.granted && (
        <Button variant="outline" onPress={retry}>
          <Text>{t('Scan again')}</Text>
        </Button>
      )}
      <View className="flex-row items-center gap-2">
        <Input
          className="min-w-0 flex-1"
          accessibilityLabel={t('Friend invite link')}
          placeholder={t('Paste an invite link')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={invite}
          onChangeText={setInvite}
        />
        <Button
          size="icon"
          accessibilityLabel={t('Open shared plan')}
          disabled={!invite.trim()}
          onPress={() => {
            try {
              appNavigation.open(scannedInviteTarget(invite.trim()), 'replace');
            } catch {
              setError('Invalid invite link.');
            }
          }}
        >
          <ArrowRight size={20} color={colors.primaryForeground} />
        </Button>
      </View>
      <Button variant="ghost" onPress={() => appNavigation.back('/tonight')}>
        <Text>{t('Cancel')}</Text>
      </Button>
    </View>
  );
}
