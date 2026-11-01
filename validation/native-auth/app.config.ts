import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ExpoConfig } from 'expo/config';

const runtime = JSON.parse(
  readFileSync(path.resolve(__dirname, '../../output/native-auth/runtime.json'), 'utf8'),
) as { origin: string; runId: string };
const origin = new URL(runtime.origin);
if (
  origin.protocol !== 'http:' ||
  !/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(origin.hostname) ||
  !/^gaute-social-proof-[\da-f-]+$/.test(runtime.runId)
)
  throw Error('The native auth proof requires its disposable local backend.');

export default {
  name: 'Gaute local auth proof',
  slug: 'gaute-native-auth-proof',
  scheme: 'gaute-strava-proof',
  version: '0.0.0',
  platforms: ['android', 'ios'],
  plugins: ['expo-router', 'expo-secure-store', 'expo-web-browser'],
  extra: { proofOrigin: runtime.origin, proofRunId: runtime.runId },
  // No EAS project, updates endpoint, production backend or real user data.
} satisfies ExpoConfig;
