import { ContributionError } from './catalogue-contributions';

const repository = 'CyberStefNef/gaute';
const repositoryId = 1424537051;
type GithubWriter = { id: number; login: string };

/** Check GitHub on every request. Never retain the GitHub bearer credential. */
export async function githubWriter(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<GithubWriter> {
  if (!/^[A-Za-z0-9_]{20,255}$/.test(token))
    throw new ContributionError(
      'Sign in with GitHub CLI: gh auth login --hostname github.com',
      401,
    );
  async function get(route: string) {
    let response: Response;
    try {
      response = await fetcher('https://api.github.com' + route, {
        // Workers do not support 'error'; a redirect is refused below instead.
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2026-03-10',
          'User-Agent': 'Gaute-venue-contributions',
          'Cache-Control': 'no-cache',
        },
      });
    } catch {
      throw new ContributionError('GitHub access could not be verified. Retry later.', 503);
    }
    if (response.status === 401)
      throw new ContributionError(
        'GitHub login expired. Run gh auth login --hostname github.com.',
        401,
      );
    if (
      response.type === 'opaqueredirect' ||
      (response.status >= 300 && response.status < 400) ||
      response.status === 429 ||
      response.status >= 500 ||
      response.headers.get('x-ratelimit-remaining') === '0'
    )
      throw new ContributionError('GitHub access verification is unavailable. Retry later.', 503);
    if (!response.ok)
      throw new ContributionError(
        'GitHub write access to CyberStefNef/gaute is required. Check your active GitHub account and repository access.',
        403,
      );
    try {
      return await response.json();
    } catch {
      throw new ContributionError('GitHub returned an invalid access response. Retry later.', 503);
    }
  }
  const user = await get('/user');
  if (
    !user ||
    user.type !== 'User' ||
    !Number.isSafeInteger(user.id) ||
    user.id <= 0 ||
    typeof user.login !== 'string' ||
    !/^[a-zA-Z0-9-]{1,39}$/.test(user.login)
  )
    throw new ContributionError(
      'Sign in with a personal GitHub account that can write to CyberStefNef/gaute.',
      403,
    );
  const repo = await get('/repos/' + repository);
  if (
    repo?.id !== repositoryId ||
    repo.full_name?.toLowerCase() !== repository.toLowerCase() ||
    repo.permissions?.push !== true ||
    repo.archived ||
    repo.disabled
  )
    throw new ContributionError(
      'Current GitHub write access to CyberStefNef/gaute is required to contribute venues.',
      403,
    );
  return { id: user.id, login: user.login };
}
