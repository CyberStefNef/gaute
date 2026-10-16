import * as Location from 'expo-location';

export type Position = { latitude: number; longitude: number };

export async function getPosition(): Promise<Position> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Allow location in Settings to find nearby bars.');
  const cached = await Location.getLastKnownPositionAsync({ maxAge: 60000, requiredAccuracy: 150 }).catch(() => null);
  if (cached) return cached.coords;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Location timed out. Try again outdoors.')), 15000); }),
    ]);
    return position.coords;
  } finally { if (timer) clearTimeout(timer); }
}
