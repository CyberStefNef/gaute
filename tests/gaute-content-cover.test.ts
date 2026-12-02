import assert from 'node:assert/strict';
import test from 'node:test';
import { gauteCoversContent } from '../src/lib/gaute-roaming';

// A 390 x 640 scroll view below a 100 px header, ending on the tab bar at 740.
function page(height: number, offset: number, viewport = { top: 100, height: 640 }) {
  return {
    offset: { get: () => offset },
    height: { get: () => height },
    inset: 72,
    viewport: () => ({ pageX: 0, pageY: viewport.top, width: 390, height: viewport.height }),
  };
}
const floor = { x: 200, y: 736 };

test('Gaute shows on the empty end of a page and hides while content is under him', () => {
  // Short page: the content ends well above the floor.
  assert.equal(gauteCoversContent(floor, page(400, 0)), false);
  // Long page, scrolled to the top: rows lie under him.
  assert.equal(gauteCoversContent(floor, page(2000, 0)), true);
  // Scrolled to the end: only the reserved 72 px are under him.
  assert.equal(gauteCoversContent(floor, page(2000, 2000 - 640)), false);
  // A few pixels before the end, the last row reaches his head.
  assert.equal(gauteCoversContent(floor, page(2000, 2000 - 640 - 40)), true);
});

test('fixed controls below a scroll view count as content', () => {
  // A sheet footer starts at 680; the floor is below the scroll view.
  assert.equal(gauteCoversContent(floor, page(300, 0, { top: 100, height: 580 })), true);
});

test('margins beside the page column and the header stay free', () => {
  const wide = {
    ...page(4000, 0),
    viewport: () => ({ pageX: 0, pageY: 100, width: 1440, height: 640 }),
  };
  assert.equal(gauteCoversContent({ x: 1400, y: 736 }, wide), false);
  assert.equal(gauteCoversContent({ x: 720, y: 736 }, wide), true);
  assert.equal(gauteCoversContent({ x: 200, y: 90 }, page(4000, 0)), false);
  assert.equal(gauteCoversContent(floor, { ...page(4000, 0), viewport: () => null }), false);
});
