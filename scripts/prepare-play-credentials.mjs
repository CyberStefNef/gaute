import { access, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(homedir(), '.local/share/pils-oslo/signing');
const keystorePath = path.resolve(
  process.env.PILS_KEYSTORE || path.join(directory, 'release.keystore'),
);
try {
  await access(keystorePath);
  const password =
    process.env.PILS_STORE_PASSWORD ||
    (await readFile(path.join(directory, 'password'), 'utf8')).trimEnd();
  if (!password) throw Error('Empty signing password');
  const credentials = {
    android: {
      keystore: {
        keystorePath,
        keystorePassword: password,
        keyAlias: 'pils-oslo',
        keyPassword: password,
      },
    },
  };
  // Refuse to replace an existing credentials file; it may contain iOS keys.
  await writeFile(
    path.join(root, 'credentials.json'),
    JSON.stringify(credentials, null, 2) + '\n',
    { mode: 0o600, flag: 'wx' },
  );
  console.log('Created ignored credentials.json using the existing Android release key.');
} catch (error) {
  if (error.code === 'EEXIST')
    console.error(
      'credentials.json already exists; keep it or remove it explicitly before regenerating.',
    );
  else
    console.error(
      'Could not prepare signing credentials. Check PILS_KEYSTORE and PILS_STORE_PASSWORD, or the existing workstation signing files.',
    );
  process.exitCode = 1;
}
