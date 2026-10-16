import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm } from '../src/lib/domain';

const oslo = { latitude: 59.9139, longitude: 10.7522 };

test('GPS radius distances are kilometres and include the current position', () => {
  assert.equal(distanceKm(oslo, oslo), 0);
  // Four thousandths of a latitude degree is about 445 m, inside the 0.5 km option.
  const near = distanceKm(oslo, { ...oslo, latitude: oslo.latitude + 0.004 });
  assert.ok(near > 0.444 && near < 0.446);
  assert.ok(near < 0.5);
  const outside = distanceKm(oslo, { ...oslo, latitude: oslo.latitude + 0.005 });
  assert.ok(outside > 0.5 && outside < 1);
});

test('east-west GPS radius uses Oslo latitude rather than equatorial distance', () => {
  const east = { ...oslo, longitude: oslo.longitude + 0.02 };
  const distance = distanceKm(oslo, east);
  // At Oslo latitude, 0.02 longitude degrees is roughly 1.1 km, not 2.2 km.
  assert.ok(distance > 1.11 && distance < 1.12);
  assert.ok(distance > 1 && distance < 2);
  assert.ok(Math.abs(distance - distanceKm(east, oslo)) < 1e-9);
});

test('nearby mode excludes a fix far outside the largest five kilometre option', () => {
  const far = distanceKm(oslo, { ...oslo, longitude: oslo.longitude + 1 });
  assert.ok(far > 55 && far < 56);
  assert.ok(far > 5);
});
