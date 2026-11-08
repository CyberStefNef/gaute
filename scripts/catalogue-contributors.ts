// Host bootstrap/recovery only. Contributors use the remote API/CLI instead.
import { writeFileSync } from 'node:fs';
import { CatalogueContributions } from '../server/hosted/catalogue-contributions';
const [command, name, role, output] = process.argv.slice(2);
if (
  command !== 'issue' ||
  !name ||
  !['contributor', 'reviewer'].includes(role) ||
  !output ||
  !process.env.GAUTE_DATA_DIR
)
  throw Error(
    'Usage: GAUTE_DATA_DIR=/persistent/path catalogue-contributors issue NAME contributor|reviewer /private/new-token-file',
  );
writeFileSync(output, '', { mode: 0o600, flag: 'wx' });
const store = new CatalogueContributions(process.env.GAUTE_DATA_DIR);
try {
  const credential = store.issue('host-operator', name, role as 'contributor' | 'reviewer');
  // Refuse to overwrite another credential. Never print the bearer token in logs.
  writeFileSync(output, credential.token + '\n', { mode: 0o600 });
  console.log(
    JSON.stringify({
      id: credential.id,
      name: credential.name,
      role: credential.role,
      expiresAt: credential.expiresAt,
      tokenFile: output,
    }),
  );
} finally {
  store.close();
}
