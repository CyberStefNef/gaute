import type { Position } from './location';

let pending: Promise<Position> | undefined;

function readBrowserPosition(options: PositionOptions) {
  return new Promise<Position>((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Could not locate you. Try again.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) =>
        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy ?? null,
          timestamp,
        }),
      (error) =>
        reject(
          new Error(
            error.code === 1
              ? 'Allow location in Settings to find nearby bars.'
              : error.code === 3
                ? 'Location timed out. Try again outdoors.'
                : 'Could not locate you. Try again.',
          ),
        ),
      options,
    );
  });
}

// Let the browser reuse its permission grant and obtain the fix in one call.
// Expo's web permission request otherwise obtains a separate, unbounded fix,
// and fails altogether in browsers without the Permissions API.
export function getPosition(): Promise<Position> {
  pending ??= readBrowserPosition({
    maximumAge: 60000,
    timeout: 15000,
    enableHighAccuracy: false,
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}

export async function getPositionIfGranted(): Promise<Position | null> {
  // A missing Permissions API must not trigger an unsolicited browser prompt.
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return null;
  const permission = await navigator.permissions.query({ name: 'geolocation' }).catch(() => null);
  return permission?.state === 'granted' ? getPosition() : null;
}

export function getPriceCheckInPosition(): Promise<Position> {
  return readBrowserPosition({ enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
}
