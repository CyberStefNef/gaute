import type { RefObject } from 'react';
import { PixelRatio, Platform, type ViewInstance } from 'react-native';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import { CARD_SIZE, type EveningCard } from './evening-share';

/**
 * The capture size in the unit each platform expects: Android takes whole
 * physical pixels, iOS takes points and multiplies them by the screen scale.
 */
function captureSize() {
  const width = CARD_SIZE.width * CARD_SIZE.scale;
  const height = CARD_SIZE.height * CARD_SIZE.scale;
  if (Platform.OS === 'android') return { width, height };
  const ratio = PixelRatio.get();
  return { width: width / ratio, height: height / ratio };
}

/**
 * Captures the on-screen card (laid out at its full size by `EveningCardView`)
 * as a 1080 × 1920 PNG and opens the share sheet. Returns false when this
 * device cannot share files.
 */
export async function shareEveningImage(
  view: RefObject<ViewInstance | null>,
  _card: EveningCard,
  title: string,
) {
  if (!view.current || !(await Sharing.isAvailableAsync())) return false;
  const uri = await captureRef(view, {
    format: 'png',
    quality: 1,
    result: 'tmpfile',
    ...captureSize(),
  });
  await Sharing.shareAsync(uri, {
    mimeType: 'image/png',
    UTI: 'public.png',
    dialogTitle: title,
  });
  return true;
}
