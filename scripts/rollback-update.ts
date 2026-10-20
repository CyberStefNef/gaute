import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { sign, createPublicKey, X509Certificate } from 'node:crypto';
import path from 'node:path';

// Prepare locally. Installation on the update server is a separate, explicit operation.
function argument(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}
const platform = argument('--platform');
const runtimeVersion = argument('--runtime');
if (
  (platform !== 'android' && platform !== 'ios') ||
  !runtimeVersion ||
  !/^[-a-zA-Z0-9_.]+$/.test(runtimeVersion)
)
  throw Error('Use --platform android|ios --runtime <installed-native-runtime>');
const keyPath = process.env.GAUTE_UPDATE_KEY;
if (!keyPath) throw Error('Set GAUTE_UPDATE_KEY to the update signing key file');
const key = readFileSync(keyPath);
const certificate = new X509Certificate(readFileSync('certificates/update-certificate.pem'));
if (!certificate.publicKey.equals(createPublicKey(key)))
  throw Error('Update key does not match the trusted certificate');
const directive = JSON.stringify({
  type: 'rollBackToEmbedded',
  parameters: { commitTime: new Date().toISOString() },
  extra: { platform, runtimeVersion },
});
const signature = sign('RSA-SHA256', Buffer.from(directive), key).toString('base64');
const directory = path.join(platform === 'ios' ? 'updates/ios' : 'updates', 'rollbacks');
mkdirSync(directory, { recursive: true });
const destination = path.join(directory, runtimeVersion + '.json');
writeFileSync(destination + '.tmp', JSON.stringify({ directive, signature }), { mode: 0o644 });
renameSync(destination + '.tmp', destination);
console.log(`Signed ${platform} rollback prepared at ${destination}`);
