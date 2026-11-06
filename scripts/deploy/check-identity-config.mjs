// Validate guest identity configuration from the environment without printing
// any value. Exits non-zero, naming only the invalid variable.
const problems = [];
const secret = process.env.BETTER_AUTH_SECRET ?? '';
if (secret.length < 32) problems.push('BETTER_AUTH_SECRET must be at least 32 characters');
try {
  const ring = JSON.parse(process.env.GAUTE_PRIVATE_DATA_KEYS ?? '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(ring.active)) throw Error();
  if (Buffer.from(ring.keys?.[ring.active] ?? '', 'base64').length !== 32) throw Error();
} catch {
  problems.push('GAUTE_PRIVATE_DATA_KEYS must be {"active":id,"keys":{id:<base64 32 bytes>}}');
}
const origin = process.env.GAUTE_SOCIAL_WEB_ORIGIN;
if (origin !== undefined && !/^https?:\/\/[^/]+$/.test(origin))
  problems.push('GAUTE_SOCIAL_WEB_ORIGIN must be an origin such as https://gaute.beer');
if (problems.length) {
  for (const problem of problems) console.error('::error::' + problem);
  process.exit(1);
}
console.log('Guest identity configuration is valid.');
