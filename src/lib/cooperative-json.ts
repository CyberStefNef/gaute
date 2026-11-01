import { runSteps } from './cooperative-work';

/** Split catalogue containers while keeping JSON grammar/values in the native parser. */
function* parseSteps(text: string): Generator<void, unknown> {
  let at = 0;
  const space = () => {
    while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r' || text[at] === '\n') at++;
  };
  const stringEnd = (start: number) => {
    for (let end = start + 1; end < text.length; end++) {
      if (text[end] === '"') return end + 1;
      if (text[end] === '\\') end++;
    }
    throw new SyntaxError('Unterminated JSON string');
  };
  let block = '',
    blockStart = -1;
  function* valueEnd(): Generator<void, number> {
    let depth = 0,
      offset = at,
      quoted = false,
      escaped = false;
    while (offset < text.length) {
      if (offset < blockStart || offset >= blockStart + block.length) {
        blockStart = offset;
        block = text.slice(offset, offset + 4096);
      }
      for (let i = offset - blockStart; i < block.length; i++) {
        const char = block.charCodeAt(i);
        if (quoted) {
          if (escaped) escaped = false;
          else if (char === 92) escaped = true;
          else if (char === 34) quoted = false;
        } else if (char === 34) quoted = true;
        else if (char === 91 || char === 123) depth++;
        else if (char === 44) {
          if (!depth) return blockStart + i;
        } else if (char === 93 || char === 125) {
          if (!depth) return blockStart + i;
          depth--;
        }
      }
      offset = blockStart + block.length;
      yield;
    }
    return text.length;
  }
  function* value(): Generator<void, unknown> {
    space();
    const start = at;
    at = yield* valueEnd();
    return JSON.parse(text.slice(start, at));
  }
  function* array(): Generator<void, unknown[]> {
    const result: unknown[] = [];
    at++;
    space();
    if (text[at] === ']') {
      at++;
      return result;
    }
    let batch = at,
      count = 0;
    for (;;) {
      space();
      if (at === text.length || [']', '}', ','].includes(text[at]))
        throw new SyntaxError('Missing JSON array value');
      at = yield* valueEnd();
      count++;
      const separator = text[at];
      if (at - batch >= 8192 || count >= 64 || separator !== ',') {
        result.push(...JSON.parse('[' + text.slice(batch, at) + ']'));
        batch = at + 1;
        count = 0;
      }
      space();
      at++;
      if (separator === ']') return result;
      if (separator !== ',') throw new SyntaxError('Invalid JSON array');
      yield;
    }
  }
  function* object(): Generator<void, Record<string, unknown>> {
    const result: Record<string, unknown> = {};
    at++;
    space();
    if (text[at] === '}') {
      at++;
      return result;
    }
    for (;;) {
      space();
      if (text[at] !== '"') throw new SyntaxError('Invalid JSON property');
      const end = stringEnd(at);
      const key: string = JSON.parse(text.slice(at, end));
      at = end;
      space();
      if (text[at++] !== ':') throw new SyntaxError('Invalid JSON property');
      space();
      // Top-level catalogue arrays contain bounded venue/city/beer records.
      const field = text[at] === '[' ? yield* array() : yield* value();
      Object.defineProperty(result, key, {
        value: field,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      yield;
      space();
      const separator = text[at++];
      if (separator === '}') return result;
      if (separator !== ',') throw new SyntaxError('Invalid JSON object');
    }
  }
  space();
  const result =
    text[at] === '{' ? yield* object() : text[at] === '[' ? yield* array() : yield* value();
  space();
  if (at !== text.length) throw new SyntaxError('Unexpected content after JSON');
  return result;
}

export function parseJsonInBackground(text: string, signal?: AbortSignal) {
  return runSteps(parseSteps(text), signal);
}

/** Catalogue arrays are encoded a record at a time, rather than one 14 MB task. */
function* encodeSteps(value: Record<string, unknown>): Generator<void, string> {
  const parts = ['{'];
  let first = true;
  for (const [key, field] of Object.entries(value)) {
    if (field === undefined) continue;
    if (!first) parts.push(',');
    first = false;
    parts.push(JSON.stringify(key), ':');
    if (Array.isArray(field)) {
      parts.push('[');
      for (let i = 0; i < field.length; i++) {
        if (i) parts.push(',');
        parts.push(JSON.stringify(field[i]) ?? 'null');
        yield;
      }
      parts.push(']');
    } else parts.push(JSON.stringify(field));
    yield;
  }
  parts.push('}');
  return parts.join('');
}

export function encodeJsonInBackground(value: Record<string, unknown>) {
  return runSteps(encodeSteps(value));
}
