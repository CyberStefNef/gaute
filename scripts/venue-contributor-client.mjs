import { submissionSchema } from './venue-contribution-schema.mjs';
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/**
 * @param {Record<string,string|undefined>} env
 * @param {typeof fetch} fetcher
 * @param {(() => string) | undefined} [githubToken]
 */
export function contributorClient(env = process.env, fetcher = fetch, githubToken = undefined) {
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
    if (!tokenFile) {
      if (base.origin !== 'https://gaute.beer' && env.GAUTE_GITHUB_AUTH_ORIGIN !== base.origin)
        throw Error(
          'Automatic GitHub login is restricted to https://gaute.beer. For a trusted alternate deployment, explicitly set GAUTE_GITHUB_AUTH_ORIGIN to its exact origin.',
        );
      let token;
      try {
        token = githubToken
          ? githubToken()
          : env.GH_TOKEN ||
            env.GITHUB_TOKEN ||
            execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
              encoding: 'utf8',
              timeout: 15000,
              stdio: ['ignore', 'pipe', 'ignore'],
              env: { ...process.env, ...env },
            });
      } catch {
        throw Error('Sign in with GitHub CLI first: gh auth login --hostname github.com');
      }
      token = String(token).trim();
      if (!/^[A-Za-z0-9_]{20,255}$/.test(token))
        throw Error('No valid GitHub login. Run gh auth login --hostname github.com');
      return token;
    }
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
      signal: AbortSignal.timeout(
        method === 'POST' && (path.endsWith('/publish') || path === '/submissions')
          ? 180000
          : 30000,
      ),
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
    'Validate and publish a venue using current GitHub repository write access. Reuse requestKey when retrying identical content. Legacy contributor credentials save a draft instead.',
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
    destructiveHint: name === 'submit_venue',
    idempotentHint: true,
    openWorldHint: true,
  },
}));
