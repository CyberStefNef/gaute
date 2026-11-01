import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('an interrupted upstream response does not crash the local preview proxy or its next request', async (context) => {
  const upstream = createServer((request, response) => {
    if (request.url === '/api/interrupted') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('partial response');
      setTimeout(() => response.destroy(), 20);
    } else response.end('healthy');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  context.after(() => {
    upstream.closeAllConnections();
    upstream.close();
  });
  const port = (upstream.address() as AddressInfo).port;
  const source = readFileSync('scripts/validate-social-auth.mjs', 'utf8');
  const handlerSource = source.slice(
    source.indexOf('const handleRequest ='),
    source.indexOf('const proxy ='),
  );
  // Execute the real proxy handler without starting its backend or proof suite.
  const handler = new Function(
    'backendPort',
    'sitePort',
    'applicationPreview',
    'readFileSync',
    'path',
    'working',
    handlerSource + '; return handleRequest;',
  )(port, port, false, readFileSync, path, '.');
  const proxy = createServer(handler);
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  context.after(() => {
    proxy.closeAllConnections();
    proxy.close();
  });
  const origin = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  const failed = await fetch(origin + '/api/interrupted');
  assert.equal(failed.status, 502);
  await failed.arrayBuffer();
  const healthy = await fetch(origin + '/api/healthy');
  assert.equal(healthy.status, 200);
  assert.equal(await healthy.text(), 'healthy');
});
