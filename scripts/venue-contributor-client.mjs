import { submissionSchema } from './venue-contribution-schema.mjs';
import { readFileSync, statSync } from 'node:fs';

/** @param {Record<string,string|undefined>} env */
export function contributorClient(env = process.env, fetcher = fetch) {
  const base = new URL(env.GAUTE_CATALOGUE_URL || 'https://gaute.beer');
  if (
    base.username ||
    base.password ||
    (base.protocol !== 'https:' &&
      !(
        base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
      )) ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  )
    throw Error(
      'GAUTE_CATALOGUE_URL must be an HTTPS origin (HTTP is allowed on loopback for tests).',
    );
  const tokenFile = env.GAUTE_CONTRIBUTOR_TOKEN_FILE;
  function credential() {
    if (!tokenFile)
      throw Error('Set GAUTE_CONTRIBUTOR_TOKEN_FILE to your private contributor credential file.');
    const info = statSync(tokenFile);
    if (!info.isFile() || info.mode & 0o077)
      throw Error('Contributor credential file must be private (chmod 600).');
    const token = readFileSync(tokenFile, 'utf8').trim();
    if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid contributor credential file.');
    return token;
  }
  async function request(path, method = 'GET', body, key) {
    const response = await fetcher(new URL('/api/catalogue/contributions' + path, base), {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(method === 'POST' && path.endsWith('/publish') ? 180000 : 30000),
      headers: {
        Authorization: 'Bearer ' + credential(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const value = await response.json();
    if (!response.ok)
      throw Error(`${response.status}: ${value.error || 'Contribution request failed'}`);
    return value;
  }
  return {
    request,
    async call(name, args = {}) {
      switch (name) {
        case 'cities':
          return request('/cities');
        case 'search_venues':
          return request(
            '/venues?' +
              new URLSearchParams({
                q: args.query ?? '',
                ...(args.city ? { city: args.city } : {}),
              }),
          );
        case 'get_venue':
          return request('/venues/' + encodeURIComponent(args.id));
        case 'validate_submission':
          return request('/validate', 'POST', args.submission);
        case 'submit_venue':
          if (!args.requestKey) throw Error('A stable requestKey is required for safe retries.');
          return request('/submissions', 'POST', args.submission, args.requestKey);
        case 'submission_status':
          return request('/submissions/' + encodeURIComponent(args.id));
        case 'list_submissions':
          return request(
            '/submissions?' + new URLSearchParams({ status: args.status ?? 'pending' }),
          );
        default:
          throw Error('Unknown contributor tool.');
      }
    },
  };
}
export const contributorTools = [
  ['cities', 'List published cities and map coverage.', {}, []],
  [
    'search_venues',
    'Find existing venues before proposing an addition.',
    { query: { type: 'string' }, city: { type: 'string' } },
    [],
  ],
  ['get_venue', 'Read a venue and its revision for an update.', { id: { type: 'string' } }, ['id']],
  [
    'validate_submission',
    'Validate a proposed venue and preview its before/after data without saving.',
    { submission: submissionSchema },
    ['submission'],
  ],
  [
    'submit_venue',
    'Save a draft for human review. Does not publish. Reuse requestKey when retrying the same content.',
    { submission: submissionSchema, requestKey: { type: 'string', minLength: 8, maxLength: 80 } },
    ['submission', 'requestKey'],
  ],
  [
    'submission_status',
    'Read your submission and review/publication status.',
    { id: { type: 'string' } },
    ['id'],
  ],
  [
    'list_submissions',
    'List up to 100 submissions visible to your credential.',
    {
      status: {
        type: 'string',
        enum: ['pending', 'approved', 'rejected', 'publishing', 'published', 'conflict'],
      },
    },
    [],
  ],
].map(([name, description, properties, required]) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: {
    readOnlyHint: !['submit_venue'].includes(name),
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
}));
