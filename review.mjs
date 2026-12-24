import { diffText } from './engine.mjs'
import { sentenceRanges } from './sentences.mjs'

const wordSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'word' })
  : null
const sentenceSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'sentence' })
  : null

export function wordCount(text) {
  if (!wordSegmenter) return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length
  let count = 0
  for (const segment of wordSegmenter.segment(text)) {
    if (segment.isWordLike) count += 1
  }
  return count
}

function wordsForComparison(text) {
  const normalized = text.normalize('NFC').toLowerCase()
  const words = wordSegmenter
    ? Array.from(wordSegmenter.segment(normalized)).filter(word => word.isWordLike).map(word => word.segment)
    : normalized.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu) ?? []
  return words.map(word => word.replace(/\p{P}/gu, ''))
}

// Exact word-level Levenshtein alignment.  First minimize edit count, then
// minimize insertions/deletions to prefer substitutions where tied.  The
// encoded cost permits a rolling-row DP with O(min(n,m)) memory, no traceback.
function wordEdits(before, after) {
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
  let leftEnd = before.length, rightEnd = after.length
  while (leftEnd > prefix && rightEnd > prefix && before[leftEnd - 1] === after[rightEnd - 1]) {
    leftEnd--; rightEnd--
  }
  let left = before.slice(prefix, leftEnd), right = after.slice(prefix, rightEnd)
  const delta = right.length - left.length
  let distance, indels
  if (!left.length || !right.length) {
    distance = indels = Math.max(left.length, right.length)
  } else {
    // If no word can match, the optimal alignment consists of substitutions
    // followed by whichever insertions/deletions remain; avoid quadratic work.
    const set = new Set(left)
    if (!right.some(word => set.has(word))) {
      distance = Math.max(left.length, right.length)
      indels = Math.abs(delta)
    } else {
      // Smaller row reduces memory overhead.  Indels remain symmetric.
      if (right.length > left.length) [left, right] = [right, left]
      const stride = left.length + right.length + 1, indelCost = stride + 1
      let prev = new Float64Array(right.length + 1)
      let row = new Float64Array(right.length + 1)
      for (let j = 1; j <= right.length; j++) prev[j] = prev[j - 1] + indelCost
      for (let i = 1; i <= left.length; i++) {
        row[0] = i * indelCost
        const token = left[i - 1]
        for (let j = 1; j <= right.length; j++) {
          const substitution = prev[j - 1] + (token === right[j - 1] ? 0 : stride)
          const deletion = prev[j] + indelCost
          const insertion = row[j - 1] + indelCost
          row[j] = Math.min(substitution, deletion, insertion)
        }
        ;[prev, row] = [row, prev]
      }
      const encoded = prev[right.length]
      distance = Math.floor(encoded / stride)
      indels = encoded % stride
    }
  }
  return { distance, added: (indels + delta) / 2, removed: (indels - delta) / 2, replaced: distance - indels }
}

export function rewriteChangeMetrics(original, revision) {
  const before = wordsForComparison(original), after = wordsForComparison(revision)
  const { distance, added, removed, replaced } = wordEdits(before, after)
  const a = original.normalize('NFC').match(/\p{P}/gu) ?? []
  const b = revision.normalize('NFC').match(/\p{P}/gu) ?? []
  const punctuationLayout = text => text.normalize('NFC').toLowerCase().replace(/[\p{L}\p{M}\p{N}]+/gu, 'w').replace(/\s+/gu, '')
  const sameWording = distance === 0
  const punctuationChanged = a.join('') !== b.join('') || (sameWording && punctuationLayout(original) !== punctuationLayout(revision) && (a.length > 0 || b.length > 0))
  return {
    percent: Math.round(100 * distance / (Math.max(before.length, after.length) || 1)),
    originalWords: before.length, revisionWords: after.length,
    added, removed, replaced, distance,
    // Punctuation is reported separately from word-level changes. It is not a
    // position-by-position punctuation diff (use the exact color diff for that).
    punctuation: { originalCount: a.length, revisionCount: b.length, changed: punctuationChanged },
  }
}

export function rewriteChangePercent(original, revision) {
  return rewriteChangeMetrics(original, revision).percent
}

export function changeGroups(segments) {
  const groups = []
  let change
  for (const [index, { kind, text }] of segments.entries()) {
    if (kind === 'same') {
      const next = segments[index + 1]
      if (change && next && next.kind !== 'same' && /^[^\S\r\n]+$/u.test(text)) {
        change.before += text
        change.after += text
        continue
      }
      groups.push({ before: text, after: text, edited: false })
      change = undefined
      continue
    }
    if (!change) {
      change = { before: '', after: '', edited: true }
      groups.push(change)
    }
    if (kind === 'removed') change.before += text
    else change.after += text
  }
  return groups
}

export function revertChange(groups, groupIndex) {
  return groups.map(({ before, after }, index) => index === groupIndex ? before : after).join('')
}

export function mapSourceRange(groups, start, end) {
  if (start < 0 || start >= end) return null
  let before = 0
  let after = 0
  for (const group of groups) {
    const limit = before + group.before.length
    if (!group.edited && start >= before && end <= limit) {
      return { start: after + start - before, end: after + end - before }
    }
    before = limit
    after += group.after.length
  }
  return null
}

function unchangedRangeMap(before, after) {
  if (before === after) return (start, end) => ({ start, end })
  const spans = []
  let oldOffset = 0
  let newOffset = 0
  for (const { kind, text } of diffText(before, after)) {
    if (kind === 'same') spans.push({ start: oldOffset, end: oldOffset + text.length, shift: newOffset - oldOffset })
    if (kind !== 'added') oldOffset += text.length
    if (kind !== 'removed') newOffset += text.length
  }
  return (start, end) => {
    const available = spans.filter(span => start >= span.start && end <= span.end)
    // A zero-width edit at an insertion can align to either side. Let the user review it again.
    if (available.length !== 1) return null
    return { start: start + available[0].shift, end: end + available[0].shift }
  }
}

function reviewComparison(before, after, coupleEdits = false) {
  const parts = changeGroups(diffText(before, after))
  const edits = parts.filter(part => part.edited)
  if (edits.length > 1 && (coupleEdits || edits.some(part => wordCount(part.before) !== wordCount(part.after)))) {
    return [{ before, after, edited: true, parts }]
  }
  return parts
}

function reviewSentencePairs(before, after, generated) {
  if (before === after) return reviewComparison(before, after)
  const left = sentenceRanges(before)
  const right = sentenceRanges(after)
  // Without aligned sentence boundaries, keep this paragraph together rather
  // than allowing a sentence split or merge to be undone in fragments.
  if (left.length !== right.length) return reviewComparison(before, after, true)
  const groups = []
  let leftEnd = 0
  let rightEnd = 0
  for (const [index, original] of left.entries()) {
    const revision = right[index]
    groups.push(...reviewComparison(before.slice(leftEnd, original.start), after.slice(rightEnd, revision.start)))
    groups.push(...reviewComparison(before.slice(original.start, original.end), after.slice(revision.start, revision.end), generated))
    leftEnd = original.end
    rightEnd = revision.end
  }
  groups.push(...reviewComparison(before.slice(leftEnd), after.slice(rightEnd)))
  return groups
}

export function reviewChangeGroups(original, revision, previous, generated = false) {
  const diff = (before, after) => {
    const paragraphBreak = /((?:\r\n|\r(?!\n)|(?<!\r)\n)(?:[^\S\r\n]*(?:\r\n|\r(?!\n)|(?<!\r)\n))+)/u
    const left = before.split(paragraphBreak)
    const right = after.split(paragraphBreak)
    if (left.length !== right.length) return reviewComparison(before, after, true)
    return left.flatMap((block, index) => index % 2
      ? reviewComparison(block, right[index])
      : reviewSentencePairs(block, right[index], generated))
  }
  const keepDecision = group => group.decision === 'accepted' || (group.decision === 'pending' && group.parts)
  if (!previous?.groups.some(keepDecision)) return diff(original, revision)

  const mapOriginal = unchangedRangeMap(previous.original, original)
  const mapRevision = unchangedRangeMap(previous.revision, revision)
  const groups = []
  let originalOffset = 0
  let revisionOffset = 0
  let precedingOriginal = 0
  let precedingRevision = 0
  for (const group of previous.groups) {
    const after = group.decision === 'rejected' ? group.before : group.after
    const originalEnd = originalOffset + group.before.length
    const revisionEnd = revisionOffset + after.length
    if (keepDecision(group)) {
      const beforeRange = mapOriginal(originalOffset, originalEnd)
      const afterRange = mapRevision(revisionOffset, revisionEnd)
      if (beforeRange && afterRange && beforeRange.start >= precedingOriginal && afterRange.start >= precedingRevision) {
        groups.push(...diff(original.slice(precedingOriginal, beforeRange.start), revision.slice(precedingRevision, afterRange.start)), group)
        precedingOriginal = beforeRange.end
        precedingRevision = afterRange.end
      }
    }
    originalOffset = originalEnd
    revisionOffset = revisionEnd
  }
  groups.push(...diff(original.slice(precedingOriginal), revision.slice(precedingRevision)))
  return groups
}

export function writingNotes(original, revision) {
  if (!revision.trim()) return []
  const notes = []
  const paragraphCount = text => text.trim().split(/\n[\t ]*\n/u).filter(part => part.trim()).length
  if (original.trim() && paragraphCount(original) !== paragraphCount(revision)) {
    notes.push('The paragraph count changed. Check that each part of the original is still represented.')
  }
  const sentences = sentenceSegmenter
    ? Array.from(sentenceSegmenter.segment(revision), part => part.segment.trim())
    : revision.split(/[.!?。！？]/u).map(part => part.trim())
  const seen = new Set()
  let repeated = false
  let lengthy = 0
  for (const sentence of sentences) {
    if (!sentence) continue
    const words = wordCount(sentence)
    if (words >= 40) lengthy += 1
    if (words < 6) continue
    const normalized = sentence.toLowerCase().replace(/\s+/gu, ' ').replace(/[.!?。！？]+$/u, '')
    if (seen.has(normalized)) repeated = true
    seen.add(normalized)
  }
  if (repeated) notes.push('A sentence repeats in the revision. Check whether the repetition is intentional.')
  if (lengthy) notes.push(`${lengthy} ${lengthy === 1 ? 'sentence has' : 'sentences have'} 40 words or more. Check whether splitting or trimming would help.`)
  return notes
}
