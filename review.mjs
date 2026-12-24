import { diffText } from './engine.mjs?v=20261224-6'
import { sentenceRanges } from './sentences.mjs?v=20261224-6'

const wordSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'word' })
  : null
const sentenceSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'sentence' })
  : null
// Saved numeric group decisions are only valid for the plan which generated
// their indexes. Changing the coupling algorithm requires a new version.
export const REVIEW_PLAN_VERSION = 3
const MAX_EXACT_WORD_CELLS = 4_000_000

export function wordCount(text) {
  if (!wordSegmenter) return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length
  let count = 0
  for (const segment of wordSegmenter.segment(text)) {
    if (segment.isWordLike) count += 1
  }
  return count
}

function wordsForComparison(text) {
  const normalized = text.normalize('NFC').toLowerCase().replace(/[’‘]/gu, "'")
  let words
  if (wordSegmenter) {
    words = []
    for (const part of wordSegmenter.segment(normalized)) if (part.isWordLike) words.push(part.segment)
  } else words = normalized.match(/\p{N}+(?:[.,]\p{N}+)+|[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu) ?? []
  // Keep punctuation inside word-like tokens: we're/were and 1.5/15 are
  // different tokens. Standalone punctuation remains a separate measure.
  return words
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
      // An exact score should never freeze the editor on a large pasted
      // replacement. Return unavailable rather than inventing a percentage.
      // Small excerpts and ordinary edits with shared prefixes/suffixes still
      // use the exact same metric.
      if (left.length * right.length > MAX_EXACT_WORD_CELLS) return null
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
  const edits = wordEdits(before, after)
  const { distance, added, removed, replaced } = edits ?? {distance:null,added:null,removed:null,replaced:null}
  const a = original.normalize('NFC').match(/\p{P}/gu) ?? []
  const b = revision.normalize('NFC').match(/\p{P}/gu) ?? []
  const punctuationLayout = text => text.normalize('NFC').toLowerCase().replace(/[\p{L}\p{M}\p{N}]+/gu, 'w').replace(/\s+/gu, '')
  const sameWording = distance === 0
  const punctuationChanged = a.join('') !== b.join('') || (sameWording && punctuationLayout(original) !== punctuationLayout(revision) && (a.length > 0 || b.length > 0))
  return {
    exact: edits !== null,
    percent: edits ? Math.round(100 * distance / (Math.max(before.length, after.length) || 1)) : null,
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

function reviewComparison(before, after, coupleEdits = false) {
  const parts = changeGroups(diffText(before, after))
  const edits = parts.filter(part => part.edited)
  if (edits.length > 1 && (coupleEdits || edits.some(part => wordCount(part.before) !== wordCount(part.after)))) {
    return [{ before, after, edited: true, parts }]
  }
  return parts
}

// Keep untouched leading/trailing text outside the decision, but couple all
// changed parts across the region. The color diff remains visible even when
// accepting a subset would leave an incoherent hybrid.
function atomicComparison(before, after) {
  const parts = changeGroups(diffText(before, after))
  const first = parts.findIndex(part => part.edited)
  if (first < 0) return parts
  let last = parts.length - 1
  while (!parts[last].edited) last--
  if (first === last) return parts
  const coupled = parts.slice(first, last + 1)
  return [...parts.slice(0, first), {
    before: coupled.map(part => part.before).join(''),
    after: coupled.map(part => part.after).join(''),
    edited: true, parts: coupled,
  }, ...parts.slice(last + 1)]
}

// Exact moved/duplicated sentences must not be paired positionally. In
// ambiguous multi-sentence rewrites, require stable local word anchors on
// both sides of each changed sentence. This is a conservative alignment
// heuristic, NOT a semantic test or guarantee of independent manual edits.
function uncertainSentenceAlignment(before, after) {
  const toSentences = text => sentenceRanges(text).map(({start,end}) => text.slice(start,end))
  const left = toSentences(before), right = toSentences(after)
  if (left.length !== right.length) return true
  const changed = new Set(left.flatMap((value,i) => value !== right[i] ? [i] : []))
  if (changed.size < 2) return false
  // Bounded work and conservative fallback for especially large revisions.
  if (left.length > 256) return true
  const words = text => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const a = left.map(words), b = right.map(words)
  const signatures = list => list.map(row => row.join(' '))
  const l = signatures(a), r = signatures(b)
  const uniqueIndex = list => {
    const indexes = new Map()
    for (const [i, value] of list.entries()) indexes.set(value, indexes.has(value) ? -1 : i)
    return indexes
  }
  const lIndex = uniqueIndex(l), rIndex = uniqueIndex(r)
  for (const i of changed) {
    if (lIndex.get(l[i]) === -1 || rIndex.get(r[i]) === -1 ||
        (lIndex.has(r[i]) && lIndex.get(r[i]) !== i) ||
        (rIndex.has(l[i]) && rIndex.get(l[i]) !== i)) return true
  }
  const ownerMap = list => {
    const owners = new Map()
    for (const [i, row] of list.entries()) for (const word of new Set(row)) {
      // Numbers shorter than three characters still carry protected facts.
      if (word.length < 3 && !/\p{N}/u.test(word)) continue
      owners.set(word, owners.has(word) ? -1 : i)
    }
    return owners
  }
  const anchored = (source, revision) => {
    const owners = ownerMap(source)
    for (const i of changed) {
      let own = false
      for (const word of revision[i]) {
        const owner = owners.get(word)
        if (owner === i) own = true
        else if (changed.has(owner)) return false
      }
      if (!own) return false
    }
    return true
  }
  return !anchored(a,b) || !anchored(b,a)
}

function reviewSentencePairs(before, after) {
  if (before === after) return reviewComparison(before, after)
  const left = sentenceRanges(before)
  const right = sentenceRanges(after)
  // Without aligned sentence boundaries, keep this paragraph together rather
  // than allowing a sentence split or merge to be undone in fragments.
  if (left.length !== right.length) return atomicComparison(before, after)
  const groups = []
  let leftEnd = 0
  let rightEnd = 0
  for (const [index, original] of left.entries()) {
    const revision = right[index]
    groups.push(...reviewComparison(before.slice(leftEnd, original.start), after.slice(rightEnd, revision.start)))
    groups.push(...reviewComparison(before.slice(original.start, original.end), after.slice(revision.start, revision.end), true))
    leftEnd = original.end
    rightEnd = revision.end
  }
  groups.push(...reviewComparison(before.slice(leftEnd), after.slice(rightEnd)))
  return groups
}

export function reviewChangeGroups(original, revision, _previous, generated = false) {
  // AI proposals are assessed as a whole, not as independent word swaps.
  // Never re-use an earlier partial plan for a newly generated/reordered
  // proposal. A new comparison must receive fresh decisions.
  if (generated || uncertainSentenceAlignment(original, revision)) return atomicComparison(original, revision)
  const diff = (before, after) => {
    const paragraphBreak = /((?:\r\n|\r(?!\n)|(?<!\r)\n)(?:[^\S\r\n]*(?:\r\n|\r(?!\n)|(?<!\r)\n))+)/u
    const left = before.split(paragraphBreak)
    const right = after.split(paragraphBreak)
    // A sentence can be moved across an existing paragraph break without
    // changing the document's sentence count or sequence at all. Do not let
    // the deletion and insertion be decided separately.
    if (left.length !== right.length || left.some((block,i)=>i%2===0&&sentenceRanges(block).length!==sentenceRanges(right[i]).length)) return atomicComparison(before, after)
    return left.flatMap((block, index) => index % 2
      ? reviewComparison(block, right[index])
      : reviewSentencePairs(block, right[index]))
  }
  return diff(original, revision)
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
