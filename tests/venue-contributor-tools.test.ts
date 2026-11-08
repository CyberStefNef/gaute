import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { contributorClient } from '../scripts/venue-contributor-client.mjs';

test('contributor client keeps authentication on a configured origin and refuses public credential files', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-contributor-client-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tokenFile = path.join(root, 'token');
  writeFileSync(tokenFile, 'a'.repeat(64), { mode: 0o600 });
  const requests: any[] = [];
  const client = contributorClient(
    { GAUTE_CONTRIBUTOR_TOKEN_FILE: tokenFile, GAUTE_CATALOGUE_URL: 'https://example.invalid' },
    async (url: any, init: any) => {
      requests.push({ url: String(url), ...init });
      return Response.json({ ok: true });
    },
  );
  await client.call('submit_venue', { submission: { operation: 'add' }, requestKey: 'stable-key' });
  assert.equal(requests[0].url, 'https://example.invalid/api/catalogue/contributions/submissions');
  assert.equal(requests[0].headers['Idempotency-Key'], 'stable-key');
  assert.equal(requests[0].redirect, 'error');
  chmodSync(tokenFile, 0o644);
  await assert.rejects(() => client.call('cities'), /private/);
  assert.throws(
    () => contributorClient({ GAUTE_CATALOGUE_URL: 'http://external.invalid' }),
    /HTTPS/,
  );
  assert.throws(
    () => contributorClient({ GAUTE_CATALOGUE_URL: 'https://user:pass@example.invalid' }),
    /HTTPS/,
  );
});
test('MCP stdio negotiates tools without writing logs or exposing publication capabilities', () => {
  const messages = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'publish', arguments: { id: 'test' } },
    },
    { jsonrpc: '2.0', id: 4, method: 'ping' },
  ];
  const child = spawnSync(process.execPath, ['scripts/venue-contributor-mcp.mjs'], {
    input: messages.map((x) => JSON.stringify(x)).join('\n') + '\n',
    encoding: 'utf8',
    env: {
      ...process.env,
      GAUTE_CONTRIBUTOR_TOKEN_FILE: '',
      GAUTE_CATALOGUE_URL: 'https://example.invalid',
    },
    timeout: 10000,
  });
  assert.equal(child.status, 0, child.stderr);
  const replies = child.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(replies.length, 4);
  assert.equal(replies[0].result.protocolVersion, '2025-11-25');
  assert.ok(replies[1].result.tools.some((tool: any) => tool.name === 'submit_venue'));
  assert.ok(
    replies[1].result.tools.every(
      (tool: any) => !/(publish|review|credential|ssh)/.test(tool.name),
    ),
  );
  assert.equal(replies[2].error.code, -32602);
  assert.deepEqual(replies[3].result, {});
});
test('GitHub contributor clients use the existing login without a Gaute credential and never leak it to another origin', async () => {
  let reads = 0;
  const token = 'gho_' + 'g'.repeat(36);
  const requests: any[] = [];
  const client = contributorClient(
    {},
    async (url: any, init: any) => {
      requests.push({ url: String(url), init });
      return Response.json({ role: 'publisher' });
    },
    () => {
      reads++;
      return token;
    },
  );
  assert.equal((await client.request('/me')).role, 'publisher');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer ' + token);
  assert.equal(requests[0].url, 'https://gaute.beer/api/catalogue/contributions/me');
  const untrusted = contributorClient(
    { GAUTE_CATALOGUE_URL: 'https://untrusted.invalid' },
    async () => {
      throw Error('Should not fetch');
    },
    () => {
      reads++;
      return token;
    },
  );
  await assert.rejects(() => untrusted.request('/me'), /restricted/);
  assert.equal(reads, 1);
  const failed = contributorClient(
    {},
    async () => {
      throw Error('Should not fetch');
    },
    () => {
      throw Error(token);
    },
  );
  await assert.rejects(
    () => failed.request('/me'),
    (error: any) => /gh auth login/.test(error.message) && !error.message.includes(token),
  );
});
test('MCP rejects use before initialization and malformed input with JSON-RPC errors', () => {
  const child = spawnSync(process.execPath, ['scripts/venue-contributor-mcp.mjs'], {
    input: 'not-json\n' + JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n',
    encoding: 'utf8',
    env: { ...process.env, GAUTE_CATALOGUE_URL: 'https://example.invalid' },
    timeout: 10000,
  });
  const replies = child.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(replies[0].error.code, -32700);
  assert.equal(replies[1].error.code, -32600);
});
