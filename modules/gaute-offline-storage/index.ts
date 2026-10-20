import { requireNativeModule } from 'expo';
import { Platform } from 'react-native';

export async function prepareOfflineMapStorage() {
  if (Platform.OS === 'ios')
    await requireNativeModule<{ prepareDirectory: () => Promise<void> }>(
      'GauteOfflineStorage',
    ).prepareDirectory();
}
