import { readFileSync } from 'node:fs';
import { importVerification, type VerificationFile } from '../server/verification';

const files = process.argv.slice(2);
if (!files.length) throw new Error('Pass one or more reviewed verification JSON files');
for (const file of files)
  console.log(
    file,
    JSON.stringify(importVerification(JSON.parse(readFileSync(file, 'utf8')) as VerificationFile)),
  );
