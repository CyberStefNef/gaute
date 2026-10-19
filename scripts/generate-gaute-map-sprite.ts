import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  COMPANION_MODES,
  COMPANION_FRAME_COUNT,
  COMPANION_ATLAS_FRAME,
  COMPANION_ATLAS_FRAME_HEIGHT,
  COMPANION_ATLAS_GUTTER,
  COMPANION_ATLAS_STRIDE,
  COMPANION_ATLAS_ROW_STRIDE,
} from '../src/lib/map-companion';
import { gauteMapArt } from './gaute-map-art';

async function main() {
  const temporary = await mkdtemp(path.join(tmpdir(), 'gaute-map-'));
  try {
    const images: string[] = [];
    await mkdir('assets/gaute', { recursive: true });
    for (const mode of COMPANION_MODES) {
      for (let i = 0; i < COMPANION_FRAME_COUNT; i++) {
        const name = path.join(temporary, `${mode}-${i}`);
        await writeFile(name + '.svg', gauteMapArt(mode, i));
        execFileSync('rsvg-convert', ['-o', name + '.png', name + '.svg']);
        images.push(name + '.png');
      }
    }
    execFileSync('magick', [
      'montage',
      ...images,
      '-background',
      'none',
      '-geometry',
      `${COMPANION_ATLAS_FRAME}x${COMPANION_ATLAS_FRAME_HEIGHT}+${COMPANION_ATLAS_GUTTER}+${COMPANION_ATLAS_GUTTER}`,
      '-tile',
      `8x${COMPANION_MODES.length}`,
      'assets/gaute/map-sprites.png',
    ]);
    console.log(
      `Gaute atlas: 8 × ${COMPANION_MODES.length} frames, ${8 * COMPANION_ATLAS_STRIDE} × ${COMPANION_ATLAS_ROW_STRIDE * COMPANION_MODES.length}, transparent gutters.`,
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
