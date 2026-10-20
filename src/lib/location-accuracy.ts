export type Position = {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  approximate?: boolean;
  timestamp?: number;
};

export function approximatePosition(position: Position) {
  return (
    position.approximate === true ||
    position.accuracy == null ||
    !Number.isFinite(position.accuracy) ||
    position.accuracy < 0 ||
    position.accuracy > 150
  );
}

export function walkingRoutePosition(position: Position) {
  if (
    approximatePosition(position) ||
    !Number.isFinite(position.latitude) ||
    !Number.isFinite(position.longitude) ||
    Math.abs(position.latitude) > 90 ||
    Math.abs(position.longitude) > 180 ||
    position.timestamp == null ||
    !Number.isFinite(position.timestamp) ||
    Date.now() - position.timestamp > 60000 ||
    position.timestamp > Date.now() + 1000
  )
    throw new Error(
      'Your location is not accurate enough for a walking route. Choose a starting point on the map or search for a place.',
    );
  return position;
}
