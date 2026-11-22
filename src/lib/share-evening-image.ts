import type { RefObject } from 'react';
import { PixelRatio, type ViewInstance } from 'react-native';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import { CARD_SIZE, type EveningCard } from './evening-share';

/**
 * Captures the on-screen card as a 1080 × 1920 PNG and opens the share sheet.
 * Returns false when this device cannot share files.
 */
export async function shareEveningImage(
  view: RefObject<ViewInstance | null>,
  _card: EveningCard,
  title: string,
) {
  if (!view.current || !(await Sharing.isAvailableAsync())) return false;
  const ratio = PixelRatio.get();
  const uri = await captureRef(view, {
    format: 'png',
    quality: 1,
    result: 'tmpfile',
    width: (CARD_SIZE.width * CARD_SIZE.scale) / ratio,
    height: (CARD_SIZE.height * CARD_SIZE.scale) / ratio,
  });
  await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: title });
  return true;
}
