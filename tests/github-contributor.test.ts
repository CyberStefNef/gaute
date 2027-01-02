import test from 'node:test';
import assert from 'node:assert/strict';
import { githubWriter } from '../server/hosted/github-contributor';

const token = 'gho_' + 'g'.repeat(36);
const user = { id: 123, login: 'example-writer', type: 'User' };
const repository = { id: 1424537051, full_name: 'CyberStefNef/gaute', permissions: { push: true } };

test('GitHub authorization verifies a personal identity and the exact repository write permission', async () => {
  const requests: any[] = [];
  const fetcher = (async (url, init) => {
    requests.push({ url, init });
    return Response.json(String(url).endsWith('/user') ? user : repository);
  }) as typeof fetch;
  assert.deepEqual(await githubWriter(token, fetcher), { id: user.id, login: user.login });
  assert.deepEqual(
    requests.map((x) => x.url),
    ['https://api.github.com/user', 'https://api.github.com/repos/CyberStefNef/gaute'],
  );
  assert.ok(
    requests.every(
      (x) => x.init.redirect === 'manual' && x.init.headers.Authorization === 'Bearer ' + token,
    ),
  );
});

test('read access, forks, different repositories, archived repositories and bot identities cannot publish venues', async () => {
  for (const repo of [
    { ...repository, permissions: { push: false, pull: true } },
    { ...repository, id: 999, full_name: 'someone/gaute' },
    { ...repository, id: 999 },
    { ...repository, full_name: 'someone/gaute' },
    { ...repository, archived: true },
    { ...repository, disabled: true },
    { ...repository, permissions: { push: 'true' } },
  ]) {
    const fetcher = (async (url) =>
      Response.json(String(url).endsWith('/user') ? user : repo)) as typeof fetch;
    await assert.rejects(
      () => githubWriter(token, fetcher),
      (error: any) => error.status === 403,
    );
  }
  for (const person of [
    { ...user, type: 'Bot' },
    { ...user, id: 0 },
    { ...user, id: '123' },
    { ...user, login: '' },
    null,
  ]) {
    await assert.rejects(
      () => githubWriter(token, (async () => Response.json(person)) as typeof fetch),
      (error: any) => error.status === 403,
    );
  }
});

test('GitHub outages and expired credentials fail closed without returning upstream secrets', async () => {
  for (const [status, expected] of [
    [401, 401],
    [403, 403],
    [404, 403],
    [301, 503],
    [429, 503],
    [500, 503],
  ]) {
    await assert.rejects(
      () =>
        githubWriter(
          token,
          (async () =>
            new Response('private upstream detail ' + token, { status })) as typeof fetch,
        ),
      (error: any) => error.status === expected && !error.message.includes(token),
    );
  }
  await assert.rejects(
    () =>
      githubWriter(
        token,
        (async () =>
          new Response('', {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0' },
          })) as typeof fetch,
      ),
    (error: any) => error.status === 503,
  );
  await assert.rejects(
    () =>
      githubWriter(token, (async () => {
        throw Error(token);
      }) as typeof fetch),
    (error: any) => error.status === 503 && !error.message.includes(token),
  );
  await assert.rejects(
    () => githubWriter(token, (async () => new Response('not-json')) as typeof fetch),
    (error: any) => error.status === 503,
  );
});

test('removing GitHub write access is observed on the next request with the same token', async () => {
  let writable = true,
    count = 0;
  const fetcher = (async (url) => {
    count++;
    return Response.json(
      String(url).endsWith('/user') ? user : { ...repository, permissions: { push: writable } },
    );
  }) as typeof fetch;
  await githubWriter(token, fetcher);
  writable = false;
  await assert.rejects(
    () => githubWriter(token, fetcher),
    (error: any) => error.status === 403,
  );
  assert.equal(count, 4);
});
