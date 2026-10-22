import * as Updates from 'expo-updates';
import * as Application from 'expo-application';
import { Platform } from 'react-native';
import { createUpdateChecker } from './update-controller';
import { androidRelease, needsAndroidUpgrade } from './native-release';
import { SHARED_BASE_URL } from './shared-protocol';

export const checkAppUpdate = createUpdateChecker(
  Updates,
  async () => {
    if (Platform.OS !== 'android' || !Updates.runtimeVersion || !Application.nativeBuildVersion)
      return false;
    const response = await fetch(SHARED_BASE_URL + '/android-release', {
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error('Android release unavailable');
    return needsAndroidUpgrade(
      androidRelease(await response.json()),
      Updates.runtimeVersion,
      Application.nativeBuildVersion,
      'metadata' in Updates.manifest ? Updates.manifest.metadata : undefined,
    );
  },
  () => ({
    isUpdatePending: Updates.latestContext.isUpdatePending,
    isDownloading: Updates.latestContext.isDownloading,
    isRollBackToEmbedded: !!Updates.latestContext.rollback,
    isEmergencyLaunch: Updates.isEmergencyLaunch,
  }),
);

export const appUpdateInfo = {
  version: Application.nativeApplicationVersion,
  build: Application.nativeBuildVersion,
  runtime: Updates.runtimeVersion,
  updateId: Updates.updateId,
  embedded: Updates.isEmbeddedLaunch,
  emergencyReason: Updates.emergencyLaunchReason,
};
