// Attribute exported web chunk bytes to packages and app source folders.
// Usage: node scripts/browser/bundle-composition.cjs <export dir> [chunk prefix...]
// Requires `npx expo export --platform web --source-maps`. Metro writes an
// indexed source map with one section per module, so section offsets give
// each module's generated size without decoding mappings.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(process.argv[2], '_expo/static/js/web');
const prefixes = process.argv.slice(3);
const group = (source) => {
  const modules = source.lastIndexOf('node_modules/');
  if (modules >= 0) {
    const rest = source.slice(modules + 'node_modules/'.length).split('/');
    return rest[0].startsWith('@') ? rest[0] + '/' + rest[1] : rest[0];
  }
  const app = source.match(/\/(src\/(?:app|components|lib|data|locales)|packages\/[^/]+|convex)\//);
  return app ? app[1] + '/' + path.basename(source) : source;
};
for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js'))) {
  if (prefixes.length && !prefixes.some((prefix) => file.startsWith(prefix))) continue;
  const mapFile = path.join(dir, file + '.map');
  if (!fs.existsSync(mapFile)) continue;
  const code = fs.readFileSync(path.join(dir, file), 'utf8');
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') lineStarts.push(i + 1);
  const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
  const sections = map.sections ?? [{ offset: { line: 0, column: 0 }, map }];
  const at = ({ line, column }) => (lineStarts[line] ?? code.length) + column;
  const sizes = new Map();
  sections.forEach((section, index) => {
    const end = index + 1 < sections.length ? at(sections[index + 1].offset) : code.length;
    const bytes = end - at(section.offset);
    const key = section.map.sources?.[0] ? group(section.map.sources[0]) : '(runtime)';
    sizes.set(key, (sizes.get(key) ?? 0) + bytes);
  });
  const packages = new Map();
  for (const [key, bytes] of sizes) {
    const top = key.startsWith('src/')
      ? key.split('/').slice(0, 2).join('/')
      : key.split('/')[0].startsWith('@')
        ? key
        : key.split('/')[0];
    packages.set(top, (packages.get(top) ?? 0) + bytes);
  }
  console.log(`\n${file}  ${(code.length / 1024).toFixed(0)} KiB, ${sections.length} modules`);
  for (const [key, bytes] of [...packages].sort((a, b) => b[1] - a[1]).slice(0, 22))
    console.log(`${(bytes / 1024).toFixed(0).padStart(8)} KiB  ${key}`);
  if (process.env.FILES)
    for (const [key, bytes] of [...sizes]
      .filter(([key]) => key.startsWith('src/'))
      .sort((a, b) => b[1] - a[1])
      .slice(0, Number(process.env.FILES)))
      console.log(`${(bytes / 1024).toFixed(0).padStart(8)} KiB    ${key}`);
}
