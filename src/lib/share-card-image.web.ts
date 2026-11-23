import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import { CARD_COLORS, CARD_SIZE, type ShareCard } from './share-card';

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Shortens text with an ellipsis until it fits the width. */
function fit(context: CanvasRenderingContext2D, text: string, width: number) {
  if (context.measureText(text).width <= width) return text;
  let value = text;
  while (value && context.measureText(value + '…').width > width) value = value.slice(0, -1);
  return value.trimEnd() + '…';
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

/** A toast's lines on the card: at most two, the rest shortened. */
export function toastLines(
  context: Pick<CanvasRenderingContext2D, 'measureText'>,
  toast: string,
  width: number,
) {
  return wrap(context as CanvasRenderingContext2D, toast, width, 2);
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
  context.scale(scale, scale);
  context.fillStyle = c.background;
  context.fillRect(0, 0, width, height);
  const pad = 20,
    inner = width - pad * 2;
  context.textBaseline = 'top';

  context.font = `700 18px ${FONT}`;
  context.fillStyle = c.accent;
  context.fillText('Gaute', pad, pad);
  context.font = `400 12px ${FONT}`;
  context.fillStyle = c.muted;
  context.textAlign = 'right';
  context.fillText(card.date, width - pad, pad + 4);
  context.textAlign = 'left';

  let y = pad + 40;
  context.font = `700 24px ${FONT}`;
  context.fillStyle = c.foreground;
  for (const line of wrap(context, card.heading, inner, 2)) {
    context.fillText(line, pad, y);
    y += 30;
  }
  y += 8;

  if (card.record) {
    context.font = `600 12px ${FONT}`;
    // Like the in-app chip, a long record wraps onto a second line.
    const lines = wrap(context, '★ ' + card.record, inner - 24, 2);
    const chip = Math.max(...lines.map((line) => context.measureText(line).width)) + 24;
    const tall = 8 + lines.length * 16;
    context.fillStyle = c.accent;
    context.beginPath();
    context.roundRect(pad, y, chip, tall, 12);
    context.fill();
    context.fillStyle = c.accentForeground;
    lines.forEach((line, index) => context.fillText(line, pad + 12, y + 5 + index * 16));
    y += tall + 16;
  }

  const row = 32;
  context.font = `600 14px ${FONT}`;
  card.lines.forEach((name, index) => {
    const last = index === card.lines.length - 1 && !card.more;
    if (card.connected && !last) {
      context.fillStyle = c.muted;
      context.fillRect(pad + 5, y + 12, 2, row);
    }
    context.fillStyle = c.foreground;
    context.beginPath();
    context.arc(pad + 6, y + 9, 6, 0, Math.PI * 2);
    context.fill();
    context.fillText(fit(context, name, inner - 24), pad + 24, y + 2);
    y += row;
  });
  if (card.more) {
    context.font = `400 14px ${FONT}`;
    context.fillStyle = c.muted;
    context.fillText('+' + card.more, pad + 24, y + 2);
  }

  const statsTop = height - pad - 16 - 12 - 46;
  if (card.toast) {
    // Like the record chip, a long toast wraps onto a second line.
    context.font = `700 18px ${FONT}`;
    context.fillStyle = c.accent;
    const lines = toastLines(context, card.toast, inner);
    lines.forEach((line, index) =>
      context.fillText(line, pad, statsTop - 12 - (lines.length - index) * 22),
    );
  }
  const column = (inner - 12 * (card.stats.length - 1)) / Math.max(1, card.stats.length);
  card.stats.forEach((stat, index) => {
    const x = pad + index * (column + 12);
    context.font = `700 18px ${FONT}`;
    context.fillStyle = c.foreground;
    context.fillText(fit(context, stat.value, column), x, statsTop);
    context.font = `400 12px ${FONT}`;
    context.fillStyle = c.muted;
    context.fillText(fit(context, stat.label, column), x, statsTop + 24);
  });
  context.font = `400 12px ${FONT}`;
  context.fillStyle = c.muted;
  context.fillText(card.footer, pad, height - pad - 14);
}

/**
 * Shares the image through the Web Share API when the browser accepts files,
 * otherwise downloads it so the person can post it themselves.
 */
export async function shareCardImage(
  _view: RefObject<ViewInstance | null>,
  card: ShareCard,
  title: string,
) {
  const canvas = document.createElement('canvas');
  drawShareCard(canvas, card);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw Error('Images cannot be created in this browser.');
  const file = new File([blob], 'gaute.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title });
    return true;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
