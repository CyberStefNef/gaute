import * as Location from 'expo-location';

export type Position = { latitude: number; longitude: number };

export async function getPosition(): Promise<Position> {
  let permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== 'granted' && permission.canAskAgain) {
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (permission.status !== 'granted')
    throw new Error('Allow location in Settings to find nearby bars.');
  return readPosition();
}

// Restore location without opening a permission dialog on app launch/resume.
export async function getPositionIfGranted(): Promise<Position | null> {
  const permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== 'granted') return null;
  const cached = await Location.getLastKnownPositionAsync({
    maxAge: 300000,
    requiredAccuracy: 25000,
  }).catch(() => null);
  if (cached) return cached.coords;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Low,
        mayShowUserSettingsDialog: false,
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 5000);
      }),
    ]);
    if (
      !position ||
      Date.now() - position.timestamp > 300000 ||
      (position.coords.accuracy ?? Infinity) > 25000
    )
      return null;
    return position.coords;
  } finally {
    clearTimeout(timer);
  }
}

let pending: Promise<Position> | undefined;
function readPosition(): Promise<Position> {
  if (!pending)
    pending = findPosition().finally(() => {
      pending = undefined;
    });
  return pending;
}

async function findPosition(): Promise<Position> {
  const cached = await Location.getLastKnownPositionAsync({
    maxAge: 60000,
    requiredAccuracy: 150,
  }).catch(() => null);
  if (cached) return cached.coords;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        mayShowUserSettingsDialog: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Location timed out. Try again outdoors.')),
          15000,
        );
      }),
    ]);
    return position.coords;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
