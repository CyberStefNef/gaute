import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { scannedInviteTarget } from '@/lib/scan-invite';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function InviteScanner() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const [permission, requestPermission, refreshPermission] = useCameraPermissions();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [cameraKey, setCameraKey] = useState(0);
  const [focused, setFocused] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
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
  async function allowCamera() {
    setError('');
    try {
      await requestPermission();
    } catch {
      setError('Camera access is unavailable. You can paste an invite link instead.');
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
      <Text className="text-sm text-muted-foreground">
        {t('Point your camera at a Gaute group invite QR code.')}
      </Text>
      {!permission ? (
        <ActivityIndicator color={colors.primary} />
      ) : !permission.granted ? (
        <View className="gap-3">
          <Text>
            {t('Allow camera access to scan an invite. You can also paste the link in Tonight.')}
          </Text>
          <Button
            onPress={() => {
              if (permission.canAskAgain) void allowCamera();
              else
                void Linking.openSettings().catch(() =>
                  setError('Open device settings to allow camera access.'),
                );
            }}
          >
            <Text>{t(permission.canAskAgain ? 'Allow camera' : 'Open settings')}</Text>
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
                        router.replace(scannedInviteTarget(data));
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
      <Button
        variant="ghost"
        onPress={() =>
          router.canGoBack()
            ? router.back()
            : router.replace({ pathname: '/', params: { view: 'tonight' } })
        }
      >
        <Text>{t('Cancel')}</Text>
      </Button>
    </View>
  );
}
