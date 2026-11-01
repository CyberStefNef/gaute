import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { galleryHtml } from './visual-review-template.mjs';
import { outputPath } from './visual-review-lib.mjs';

export function reviewAccess(root) {
  const directory = path.join(root, 'var/visual-review');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, 'access.json');
  if (!existsSync(file))
    writeFileSync(file, JSON.stringify({ token: randomBytes(24).toString('hex') }), {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
  const { token } = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^[a-f0-9]{48}$/.test(token)) throw Error('Invalid review access file.');
  return { token, base: '/review/' + token + '/' };
}

export function feedbackStore(file) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  function read() {
    if (!existsSync(file)) return { version: 1, entries: {} };
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data.version !== 1 || !data.entries || Array.isArray(data.entries))
      throw Error('Invalid feedback store; existing comments were left untouched.');
    return data;
  }
  return {
    read,
    update(key, value, expectedRevision, operationId) {
      const data = read();
      const previous = data.entries[key];
      if (previous?.operationId === operationId) return { entry: previous };
      if ((previous?.revision || 0) !== expectedRevision)
        return { conflict: true, entry: previous || null };
      const entry = {
        ...value,
        revision: expectedRevision + 1,
        operationId,
        updatedAt: new Date().toISOString(),
      };
      data.entries[key] = entry;
      const temporary = file + '.' + process.pid + '.tmp';
      writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', {
        mode: 0o600,
        flush: true,
      });
      renameSync(temporary, file);
      return { entry };
    },
  };
}

function galleryReader(root) {
  let version, data;
  return () => {
    const file = path.join(root, outputPath, 'index.html');
    const next = statSync(file).mtimeMs;
    if (version !== next) {
      const html = readFileSync(file, 'utf8');
      const json = html.match(
        /<script id="gallery-data" type="application\/json">([\s\S]*?)<\/script>/,
      );
      if (!json) throw Error('Rebuild the gallery before starting review.');
      data = JSON.parse(json[1]);
      version = next;
    }
    return data;
  };
}

export function createReviewServer({
  root,
  token,
  gallery = galleryReader(root),
  file = path.join(root, 'var/visual-review/feedback.json'),
}) {
  if (!/^[a-f0-9]{48}$/.test(token)) throw Error('Invalid review access token.');
  const base = '/review/' + token + '/';
  const store = feedbackStore(file || path.join(root, 'var/visual-review/feedback.json'));
  const reviewId = createHash('sha256').update(token).digest('hex').slice(0, 16);
  const server = createServer(async (req, res) => {
    const send = (status, value, type = 'application/json') => {
      res.writeHead(status, {
        'content-type': type + ';charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex, nofollow',
        'content-security-policy':
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    try {
      if (req.url === base && req.method === 'GET') {
        send(
          200,
          galleryHtml({
            ...gallery(),
            hosted: true,
            reviewId,
            feedbackApi: 'api/feedback',
            feedback: store.read().entries,
          }),
          'text/html',
        );
        return;
      }
      if (req.url !== base + 'api/feedback') return send(404, { error: 'Not found' });
      if (req.method === 'GET') return send(200, store.read());
      if (req.method !== 'PUT') return send(405, { error: 'Method not allowed' });
      const origin = req.headers.origin;
      if (
        (origin && new URL(origin).host !== req.headers.host) ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        return send(403, { error: 'Use the review page to save comments.' });
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
        return send(415, { error: 'Expected JSON' });
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 24000) return send(413, { error: 'Comment is too long.' });
        chunks.push(chunk);
      }
      let input;
      try {
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(400, { error: 'Invalid comment' });
      }
      if (
        !input ||
        !/^[A-Z]{3}-\d{2}$/.test(input.id) ||
        !(input.imageSha256 === null || /^[a-f0-9]{64}$/.test(input.imageSha256)) ||
        !['unreviewed', 'approved', 'changes'].includes(input.decision) ||
        typeof input.note !== 'string' ||
        input.note.length > 10000 ||
        !Number.isSafeInteger(input.expectedRevision) ||
        input.expectedRevision < 0 ||
        !/^[a-zA-Z0-9-]{16,80}$/.test(input.operationId)
      )
        return send(400, { error: 'Invalid comment' });
      const card = gallery().cards.find(
        (c) => c.id === input.id && (c.sha256 || null) === input.imageSha256,
      );
      if (!card)
        return send(409, { error: 'This screenshot changed. Reload to review the new version.' });
      if (input.decision === 'approved' && !card.sha256)
        return send(400, { error: 'A missing screenshot cannot be approved.' });
      const key = card.id + ':' + (card.sha256 || 'missing');
      const result = store.update(
        key,
        {
          id: card.id,
          screen: card.screen,
          state: card.state,
          imageSha256: card.sha256 || null,
          sourceFingerprint: card.sourceFingerprint,
          platform: card.platform || null,
          decision: input.decision,
          note: input.note,
        },
        input.expectedRevision,
        input.operationId,
      );
      return send(result.conflict ? 409 : 200, result);
    } catch {
      return send(500, { error: 'Could not save. Your draft is still on this device.' });
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  return { server, base, store };
}
