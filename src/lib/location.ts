import * as Location from 'expo-location';
import type { Position } from './location-accuracy';

export type { Position } from './location-accuracy';

function positionWithAccuracy(
  position: Location.LocationObject,
  permission: Location.LocationPermissionResponse,
): Position {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    timestamp: position.timestamp,
    approximate:
      permission.ios?.accuracy === 'reduced' || permission.android?.accuracy === 'coarse',
  };
}

function usablePosition(position: Location.LocationObject, maxAge: number, maxAccuracy: number) {
  return (
    Number.isFinite(position.timestamp) &&
    position.timestamp <= Date.now() + 1000 &&
    Date.now() - position.timestamp <= maxAge &&
    Number.isFinite(position.coords.latitude) &&
    Number.isFinite(position.coords.longitude) &&
    Math.abs(position.coords.latitude) <= 90 &&
    Math.abs(position.coords.longitude) <= 180 &&
    position.coords.accuracy != null &&
    Number.isFinite(position.coords.accuracy) &&
    position.coords.accuracy >= 0 &&
    position.coords.accuracy <= maxAccuracy
  );
}

export async function getPosition(): Promise<Position> {
  let permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== 'granted' && permission.canAskAgain) {
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (permission.status !== 'granted')
    throw new Error('Allow location in Settings to find nearby bars.');
  return readPosition(permission);
}

// Restore location without opening a permission dialog on app launch/resume.
export async function getPositionIfGranted(): Promise<Position | null> {
  const permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== 'granted') return null;
  const cached = await Location.getLastKnownPositionAsync({
    maxAge: 300000,
    requiredAccuracy: 25000,
  }).catch(() => null);
  if (cached && usablePosition(cached, 300000, 25000))
    return positionWithAccuracy(cached, permission);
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
    if (!position || !usablePosition(position, 300000, 25000)) return null;
    return positionWithAccuracy(position, permission);
  } finally {
    clearTimeout(timer);
  }
}

let pending: Promise<Position> | undefined;
function readPosition(permission: Location.LocationPermissionResponse): Promise<Position> {
  if (!pending)
    pending = findPosition(permission).finally(() => {
      pending = undefined;
    });
  return pending;
}

async function findPosition(permission: Location.LocationPermissionResponse): Promise<Position> {
  const reduced =
    permission.ios?.accuracy === 'reduced' || permission.android?.accuracy === 'coarse';
  const cached = await Location.getLastKnownPositionAsync({
    maxAge: 60000,
    requiredAccuracy: reduced ? 25000 : 150,
  }).catch(() => null);
  if (cached && usablePosition(cached, 60000, reduced ? 25000 : 150))
    return positionWithAccuracy(cached, permission);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: reduced ? Location.Accuracy.Low : Location.Accuracy.Balanced,
        mayShowUserSettingsDialog: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Location timed out. Try again outdoors.')),
          15000,
        );
      }),
    ]);
    if (!usablePosition(position, 60000, 25000))
      throw new Error('Could not locate you. Try again.');
    return positionWithAccuracy(position, permission);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Price contributions require a new precise fix, rather than browse-location caches.
export async function getPriceCheckInPosition(): Promise<Position> {
  let permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== 'granted' && permission.canAskAgain)
    permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted')
    throw Error('Allow location in Settings to find nearby bars.');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        mayShowUserSettingsDialog: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Location timed out. Try again outdoors.')), 15000);
      }),
    ]);
    return positionWithAccuracy(position, permission);
  } finally {
    clearTimeout(timer);
  }
}
