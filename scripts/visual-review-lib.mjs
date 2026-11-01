import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
  renameSync,
} from 'node:fs';
import path from 'node:path';
import { galleryHtml } from './visual-review-template.mjs';

export const registryPath = 'validation/visual-review/scenarios.json';
export const outputPath = 'output/visual-review';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function writeArtifact(file, content) {
  const temporary = file + '.' + process.pid + '.tmp';
  writeFileSync(temporary, content, { mode: 0o600 });
  renameSync(temporary, file);
}
export function inside(root, file) {
  const base = realpathSync(root),
    resolved = realpathSync(path.resolve(root, file));
  const relative = path.relative(base, resolved);
  if (
    !relative ||
    relative.startsWith('..') ||
    path.isAbsolute(relative) ||
    relative.split(path.sep).includes('private')
  )
    throw Error('Only non-private files inside this checkout may be published.');
  return resolved;
}
export function pngInfo(bytes) {
  if (
    bytes.length < 33 ||
    bytes.length > 20_000_000 ||
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    bytes.toString('ascii', 12, 16) !== 'IHDR'
  )
    throw Error('Expected a PNG screenshot under 20 MB.');
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  if (!width || !height || width > 12000 || height > 30000)
    throw Error('Invalid screenshot dimensions.');
  return { width, height, sha256: digest(bytes) };
}
export function loadRegistry(root) {
  const data = JSON.parse(readFileSync(path.join(root, registryPath), 'utf8'));
  if (data.version !== 1 || !Array.isArray(data.scenarios))
    throw Error('Unsupported visual registry.');
  const ids = new Set();
  for (const s of data.scenarios) {
    if (
      !/^[A-Z]{3}-\d{2}$/.test(s.id) ||
      ids.has(s.id) ||
      ![s.section, s.screen, s.state, s.route, s.setup].every(
        (v) => typeof v === 'string' && v.length > 0,
      ) ||
      !Array.isArray(s.expect) ||
      !s.expect.length ||
      !Array.isArray(s.avoid)
    )
      throw Error('Invalid or duplicate scenario: ' + s.id);
    if (s.route.includes('recap') || s.route.includes('memories'))
      throw Error('Retired screen in registry.');
    ids.add(s.id);
  }
  return data;
}
export function candidateFingerprint(root) {
  const files = [];
  function walk(relative) {
    const dir = path.join(root, relative);
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw Error('Source symlinks cannot be fingerprinted.');
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) files.push(file);
    }
  }
  for (const dir of ['src', 'convex', 'assets', 'modules', 'packages/companion-engine/src'])
    walk(dir);
  for (const file of [
    'package.json',
    'package-lock.json',
    'app.config.ts',
    'global.css',
    'metro.config.js',
    'babel.config.js',
  ])
    if (existsSync(path.join(root, file))) files.push(file);
  const hash = createHash('sha256');
  for (const file of files.sort())
    hash
      .update(file)
      .update('\0')
      .update(readFileSync(path.join(root, file)))
      .update('\0');
  return hash.digest('hex');
}
export function checkObservation(scenario, observation) {
  let coveredDepth = null;
  observation = observation
    .split('\n')
    .filter((line) => {
      const depth = line.match(/^ */)[0].length;
      if (coveredDepth !== null && depth <= coveredDepth) coveredDepth = null;
      if (line.includes('[covered]')) {
        coveredDepth = depth;
        return false;
      }
      return coveredDepth === null;
    })
    .join('\n');
  const missing = scenario.expect.filter((text) => !observation.includes(text));
  const forbidden = scenario.avoid.filter((text) => observation.includes(text));
  if (missing.length || forbidden.length)
    throw Error(
      `State ${scenario.id} not ready. Missing: ${missing.join(', ') || 'none'}; forbidden: ${forbidden.join(', ') || 'none'}`,
    );
  if (
    /Render Error|Uncaught Error|System UI isn't responding|Application Not Responding/.test(
      observation,
    )
  )
    throw Error('Capture contains an app or system error overlay.');
}
export function readCaptures(root) {
  const file = path.join(root, outputPath, 'captures.json');
  if (!existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.version !== 1 || !Array.isArray(data.captures)) throw Error('Invalid capture index.');
  return data.captures;
}
export function registerCapture(root, scenario, imageFile, metadata) {
  if (scenario.sensitive)
    throw Error(
      'Sensitive capability screens require an invalidated/sanitized fixture and are excluded from automatic publishing.',
    );
  const bytes = readFileSync(inside(root, imageFile)),
    info = pngInfo(bytes);
  if (
    !['android', 'ios', 'web'].includes(metadata.platform) ||
    !['en', 'nb'].includes(metadata.locale) ||
    !['dark', 'light'].includes(metadata.theme) ||
    !/^[a-f0-9]{64}$/.test(metadata.sourceFingerprint)
  )
    throw Error('Invalid capture provenance.');
  const dir = path.join(root, outputPath, 'images');
  mkdirSync(dir, { recursive: true });
  const filename = path.join(outputPath, 'images', info.sha256 + '.png');
  writeFileSync(path.join(root, filename), bytes, { mode: 0o600 });
  const record = {
    scenarioId: scenario.id,
    ...metadata,
    ...info,
    image: filename,
    capturedAt: new Date().toISOString(),
  };
  const captures = readCaptures(root).filter(
    (c) =>
      !(
        c.scenarioId === scenario.id &&
        c.platform === record.platform &&
        c.locale === record.locale &&
        c.theme === record.theme
      ),
  );
  captures.push(record);
  writeArtifact(
    path.join(root, outputPath, 'captures.json'),
    JSON.stringify({ version: 1, captures }, null, 2) + '\n',
  );
  return record;
}
function asset(root, file) {
  const bytes = readFileSync(inside(root, file)),
    info = pngInfo(bytes);
  return {
    ...info,
    data: 'data:image/png;base64,' + bytes.toString('base64'),
    embedPath: inside(root, file),
  };
}
export function buildGallery(root) {
  const registry = loadRegistry(root),
    fingerprint = candidateFingerprint(root),
    captures = readCaptures(root),
    cards = [];
  for (const scenario of registry.scenarios) {
    const records = captures.filter((c) => c.scenarioId === scenario.id);
    if (scenario.sensitive && records.length)
      throw Error('Sensitive capture present in publishable index.');
    for (const record of records) {
      const image = asset(root, record.image);
      if (image.sha256 !== record.sha256)
        throw Error('Screenshot changed after capture: ' + scenario.id);
      cards.push({
        ...scenario,
        ...record,
        ...image,
        status: record.sourceFingerprint === fingerprint ? 'current' : 'stale',
        note:
          record.sourceFingerprint === fingerprint
            ? 'Captured against this exact source candidate.'
            : 'Source changed after this capture. Refresh before approving the current design.',
      });
    }
    if (
      !records.length &&
      scenario.reference &&
      !scenario.sensitive &&
      existsSync(path.join(root, scenario.reference.path))
    ) {
      const image = asset(root, scenario.reference.path);
      cards.push({
        ...scenario,
        ...scenario.reference,
        ...image,
        scenarioId: scenario.id,
        status: 'reference',
        capturedAt: statSync(path.join(root, scenario.reference.path)).mtime.toISOString(),
        sourceFingerprint: null,
      });
    }
    if (!records.length && !cards.some((c) => c.scenarioId === scenario.id))
      cards.push({
        ...scenario,
        scenarioId: scenario.id,
        status: 'missing',
        sourceFingerprint: null,
        note: scenario.gate || 'No screenshot yet. This state has not been visually reviewed.',
      });
  }
  const data = {
    version: 1,
    title: registry.title,
    generatedAt: new Date().toISOString(),
    sourceFingerprint: fingerprint,
    scenarios: registry.scenarios.length,
    cards,
  };
  const html = galleryHtml(data);
  const embedHtml = galleryHtml({
    ...data,
    cards: cards.map(({ embedPath, ...card }) => ({
      ...card,
      ...(card.data ? { data: embedPath } : {}),
    })),
  });
  mkdirSync(path.join(root, outputPath), { recursive: true });
  writeArtifact(path.join(root, outputPath, 'index.html'), html);
  writeArtifact(path.join(root, outputPath, 'embed.html'), embedHtml);
  const { cards: images, ...summary } = data;
  const publicIndex = {
    ...summary,
    cards: images.map(({ data: image, ...card }) => {
      void image;
      return card;
    }),
  };
  writeArtifact(
    path.join(root, outputPath, 'index.json'),
    JSON.stringify(publicIndex, null, 2) + '\n',
  );
  return {
    html,
    ...summary,
    counts: Object.fromEntries(
      ['current', 'stale', 'reference', 'missing'].map((status) => [
        status,
        cards.filter((c) => c.status === status).length,
      ]),
    ),
  };
}
