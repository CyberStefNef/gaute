import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import { CARD_COLORS, CARD_LAYOUT as L, CARD_SIZE, type ShareCard } from './share-card';

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Whole characters, so shortening never splits an emoji such as a toast's flag. */
function characters(text: string) {
  if (typeof Intl.Segmenter !== 'function') return Array.from(text);
  return Array.from(new Intl.Segmenter().segment(text), (part) => part.segment);
}

/** Shortens text with an ellipsis until it fits the width. */
function fit(context: CanvasRenderingContext2D, text: string, width: number) {
  if (context.measureText(text).width <= width) return text;
  const kept = characters(text);
  while (kept.length && context.measureText(kept.join('') + '…').width > width) kept.pop();
  return kept.join('').trimEnd() + '…';
}

/** Word-wraps text into at most `lines` lines. */
function wrap(context: CanvasRenderingContext2D, text: string, width: number, lines: number) {
  const result: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (context.measureText(next).width <= width || !line) line = next;
    else {
      result.push(line);
      line = word;
    }
  }
  if (line) result.push(line);
  if (result.length <= lines) return result;
  const kept = result.slice(0, lines);
  kept[lines - 1] = fit(context, result.slice(lines - 1).join(' '), width);
  return kept;
}

/** A rounded rectangle path, also in browsers without `roundRect`. */
function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

/** Text drawn from the top of its line box, like a native `Text` with that line height. */
function line(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  top: number,
  { size, line: height }: { size: number; line: number },
) {
  context.fillText(text, x, top + (height - size) / 2);
}

/** A toast's lines on the card: at most two, the rest shortened. */
export function toastLines(
  context: Pick<CanvasRenderingContext2D, 'measureText'>,
  toast: string,
  width: number,
) {
  return wrap(context as CanvasRenderingContext2D, toast, width, L.toast.lines);
}

/**
 * Draws the same layout as `ShareCardView` at 1080 × 1920. Browsers cannot
 * snapshot a React Native view without another library, so web draws directly.
 */
export function drawShareCard(canvas: HTMLCanvasElement, card: ShareCard) {
  const { width, height, scale } = CARD_SIZE;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  if (!context) throw Error('Images cannot be created in this browser.');
  const c = CARD_COLORS;
  const { pad, stop } = L;
  const inner = width - pad * 2;
  context.scale(scale, scale);
  context.fillStyle = c.background;
  context.fillRect(0, 0, width, height);
  context.textBaseline = 'top';

  context.font = `700 ${L.brand.size}px ${FONT}`;
  context.fillStyle = c.accent;
  line(context, 'Gaute', pad, pad, L.brand);
  const brand = context.measureText('Gaute').width;
  context.font = `400 ${L.date.size}px ${FONT}`;
  context.fillStyle = c.muted;
  context.textAlign = 'right';
  line(
    context,
    fit(context, card.date, inner - brand - pad),
    width - pad,
    pad + L.date.top,
    L.date,
  );
  context.textAlign = 'left';

  let y = L.heading.top;
  context.font = `700 ${L.heading.size}px ${FONT}`;
  context.fillStyle = c.foreground;
  for (const text of wrap(context, card.heading, inner, L.heading.lines)) {
    line(context, text, pad, y, L.heading);
    y += L.heading.line;
  }
  y += L.heading.after;

  if (card.record) {
    const { padX, padY } = L.record;
    context.font = `600 ${L.record.size}px ${FONT}`;
    // Like the in-app chip, a long record wraps onto a second line.
    const lines = wrap(context, '★ ' + card.record, inner - padX * 2, L.record.lines);
    const chip = Math.max(...lines.map((text) => context.measureText(text).width)) + padX * 2;
    const tall = padY * 2 + lines.length * L.record.line;
    context.fillStyle = c.accent;
    roundedRect(context, pad, y, chip, tall, L.record.radius);
    context.fill();
    context.fillStyle = c.accentForeground;
    lines.forEach((text, index) =>
      line(context, text, pad + padX, y + padY + index * L.record.line, L.record),
    );
    y += tall + L.record.after;
  }

  context.font = `600 ${stop.size}px ${FONT}`;
  card.lines.forEach((name, index) => {
    if (card.connected && (index < card.lines.length - 1 || card.more)) {
      context.fillStyle = c.muted;
      context.fillRect(pad + (stop.dot - stop.rail) / 2, y + stop.dot, stop.rail, stop.row);
    }
    context.fillStyle = c.foreground;
    context.beginPath();
    context.arc(pad + stop.dot / 2, y + stop.line / 2, stop.dot / 2, 0, Math.PI * 2);
    context.fill();
    line(context, fit(context, name, inner - stop.text), pad + stop.text, y, stop);
    y += stop.row;
  });
  if (card.more) {
    context.font = `400 ${stop.size}px ${FONT}`;
    context.fillStyle = c.muted;
    line(context, '+' + card.more, pad + stop.text, y, stop);
  }

  if (card.toast) {
    // Like the record chip, a long toast wraps onto a second line. It ends
    // just above the stats.
    context.font = `700 ${L.toast.size}px ${FONT}`;
    context.fillStyle = c.accent;
    const lines = toastLines(context, card.toast, inner);
    const top = L.stats.top - L.toast.after - lines.length * L.toast.line;
    lines.forEach((text, index) => line(context, text, pad, top + index * L.toast.line, L.toast));
  }
  const { gap } = L.stats;
  const column = (inner - gap * (card.stats.length - 1)) / Math.max(1, card.stats.length);
  card.stats.forEach((stat, index) => {
    const x = pad + index * (column + gap);
    context.font = `700 ${L.stats.value.size}px ${FONT}`;
    context.fillStyle = c.foreground;
    line(context, fit(context, stat.value, column), x, L.stats.top, L.stats.value);
    context.font = `400 ${L.stats.label.size}px ${FONT}`;
    context.fillStyle = c.muted;
    line(
      context,
      fit(context, stat.label, column),
      x,
      L.stats.top + L.stats.value.line,
      L.stats.label,
    );
  });
  context.font = `400 ${L.footer.size}px ${FONT}`;
  context.fillStyle = c.muted;
  line(context, fit(context, card.footer, inner), pad, L.footer.top, L.footer);
}

/** The finished PNG, built without waiting so the share still counts as part of the tap. */
function shareImageFile(card: ShareCard) {
  const canvas = document.createElement('canvas');
  drawShareCard(canvas, card);
  const data = atob(canvas.toDataURL('image/png').split(',')[1] ?? '');
  if (!data) throw Error('Images cannot be created in this browser.');
  const bytes = Uint8Array.from(data, (char) => char.charCodeAt(0));
  return new File([bytes], 'gaute.png', { type: 'image/png' });
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Shares the image through the Web Share API when the browser accepts files,
 * otherwise downloads it so the person can post it themselves. A browser that
 * refuses the share (for example because the tap is too long ago) also gets
 * the download; a person who closes the share sheet gets nothing.
 */
export async function shareCardImage(
  _view: RefObject<ViewInstance | null>,
  card: ShareCard,
  title: string,
) {
  const file = shareImageFile(card);
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name !== 'NotAllowedError') throw error;
    }
  }
  download(file);
  return true;
}
