const tokenPattern =
  /[\p{L}\p{M}\p{N}_]+(?:['’][\p{L}\p{M}\p{N}_]+)*|[^\S\r\n]+|\r\n|[\s\S]/gu;
const maxEdits = 384;
const maxSteps = 400_000;
const graphemeSegmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
const paragraphBreak = /((?:\r\n|\r(?!\n)|(?<!\r)\n)(?:[^\S\r\n]*(?:\r\n|\r(?!\n)|(?<!\r)\n))+)/u;

function diffTokens(text) {
  const tokens = text.match(tokenPattern) ?? [];
  if (!graphemeSegmenter || tokens.length < 2 || !/[^\x00-\x7f]/u.test(text)) return tokens;

  const boundaries = new Uint8Array(text.length + 1);
  let offset = 0;
  for (const token of tokens) {
    offset += token.length;
    boundaries[offset] = 1;
  }

  let changed = false;
  for (const { index, segment } of graphemeSegmenter.segment(text)) {
    const end = index + segment.length;
    let split = false;
    for (let inside = index + 1; inside < end; inside++) {
      if (!boundaries[inside]) continue;
      boundaries[inside] = 0;
      split = true;
    }
    if (!split) continue;
    // Preserve the whole grapheme without absorbing the neighboring word.
    boundaries[index] = 1;
    boundaries[end] = 1;
    changed = true;
  }
  if (!changed) return tokens;

  const adjusted = [];
  let start = 0;
  for (let end = 1; end < boundaries.length; end++) {
    if (!boundaries[end]) continue;
    adjusted.push(text.slice(start, end));
    start = end;
  }
  return adjusted;
}

function addSegment(segments, kind, text) {
  if (!text) return;
  const last = segments.at(-1);
  if (last?.kind === kind) last.text += text;
  else segments.push({ kind, text });
}

function sharedTokens(left, right, fromEnd = false) {
  let count = 0;
  const limit = Math.min(left.length, right.length);
  while (count < limit) {
    const a = fromEnd ? left[left.length - 1 - count] : left[count];
    const b = fromEnd ? right[right.length - 1 - count] : right[count];
    if (a !== b) break;
    count++;
  }
  return count;
}

function previousDiagonal(frontier, diagonal, distance) {
  return diagonal === -distance ||
    (diagonal !== distance && frontier.get(diagonal - 1) < frontier.get(diagonal + 1))
    ? diagonal + 1
    : diagonal - 1;
}

function backtrack(trace, left, right) {
  const edits = [];
  let x = left.length;
  let y = right.length;
  for (let distance = trace.length - 1; distance >= 0; distance--) {
    const frontier = trace[distance];
    const diagonal = x - y;
    const earlierDiagonal = previousDiagonal(frontier, diagonal, distance);
    const earlierX = frontier.get(earlierDiagonal);
    const earlierY = earlierX - earlierDiagonal;
    while (x > earlierX && y > earlierY) {
      edits.push({ kind: 'same', text: left[--x] });
      y--;
    }
    if (distance === 0) break;
    if (x === earlierX) edits.push({ kind: 'added', text: right[--y] });
    else edits.push({ kind: 'removed', text: left[--x] });
  }
  return edits.reverse();
}

function findEdits(left, right) {
  if (!left.length || !right.length) return null;
  // Cap both path search and retained history so large replacements stay responsive.
  const frontier = new Map([[1, 0]]);
  const trace = [];
  let steps = 0;
  for (let distance = 0; distance <= Math.min(maxEdits, left.length + right.length); distance++) {
    trace.push(new Map(frontier));
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      if (++steps > maxSteps) return null;
      const earlier = previousDiagonal(frontier, diagonal, distance);
      let x = frontier.get(earlier) + (earlier < diagonal ? 1 : 0);
      let y = x - diagonal;
      while (x < left.length && y < right.length && left[x] === right[y]) {
        if (++steps > maxSteps) return null;
        x++;
        y++;
      }
      if (x >= left.length && y >= right.length) return backtrack(trace, left, right);
      frontier.set(diagonal, x);
    }
  }
  return null;
}

export function diffText(original, replacement) {
  const originalParts = original.split(paragraphBreak);
  const revisedParts = replacement.split(paragraphBreak);
  if (originalParts.length > 1 && originalParts.length === revisedParts.length) {
    // Use a separate word-level comparison for each paragraph so many small
    // changes across a long draft do not exhaust one shared search budget.
    const changes = [];
    for (const [index, part] of originalParts.entries()) {
      for (const { kind, text } of diffPassage(part, revisedParts[index])) addSegment(changes, kind, text);
    }
    return changes;
  }
  return diffPassage(original, replacement);
}

function diffPassage(original, replacement) {
  if (original === replacement) return original ? [{ kind: 'same', text: original }] : [];
  const left = diffTokens(original);
  const right = diffTokens(replacement);
  const prefixLength = sharedTokens(left, right);
  const leftRest = left.slice(prefixLength);
  const rightRest = right.slice(prefixLength);
  const suffixLength = sharedTokens(leftRest, rightRest, true);
  const leftMiddle = leftRest.slice(0, leftRest.length - suffixLength);
  const rightMiddle = rightRest.slice(0, rightRest.length - suffixLength);
  const segments = [];

  addSegment(segments, 'same', left.slice(0, prefixLength).join(''));
  const edits = findEdits(leftMiddle, rightMiddle);
  if (edits) {
    for (const edit of edits) addSegment(segments, edit.kind, edit.text);
  } else {
    addSegment(segments, 'removed', leftMiddle.join(''));
    addSegment(segments, 'added', rightMiddle.join(''));
  }
  if (suffixLength) addSegment(segments, 'same', left.slice(-suffixLength).join(''));
  return segments;
}

