const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'sentence' })
  : null
const titles = /\b(?:Mr|Mrs|Ms|Mx|Dr|Prof|Sr|Jr|St|Mt|Rev|Gen|Capt|Lt|Hon|Sgt)\.$/iu
const abbreviations = /\b(?:e\.g|i\.e|cf|vs|fig|no|approx|vol|pp|dept)\.$/iu
const initials = /(?:^|\s)\p{Lu}\.$/u
const continuedSentence = /(?:\.{3,}|…)[”’"')\]]*$|[.!?。！？][”’"')\]]+$/u
const afterClosing = /^[“‘"'(\[]*/u

export function sentenceRanges(text) {
  const pieces = segmenter ? segmenter.segment(text)
    : text.matchAll(/[\s\S]+?(?:[.!?。！？…]+[”’"')\]]*(?=\s|$)|(?=\r?\n[ \t]*\r?\n)|$)/gu)
  const ranges = []
  for (const piece of pieces) {
    const value = piece.segment ?? piece[0]
    const start = piece.index + value.length - value.trimStart().length
    const end = piece.index + value.trimEnd().length
    if (end <= start) continue
    const previous = ranges.at(-1)
    if (previous && !/\r?\n[ \t]*\r?\n/u.test(text.slice(previous.end, start))) {
      const priorText = text.slice(previous.start, previous.end)
      const leading = text.slice(start, end).replace(afterClosing, '')
      const abbreviated = titles.test(priorText) || abbreviations.test(priorText) || initials.test(priorText)
      if ((abbreviated && /^[\p{L}\p{N}]/u.test(leading)) || (continuedSentence.test(priorText) && /^\p{Ll}/u.test(leading))) {
        previous.end = end
        continue
      }
    }
    ranges.push({ start, end })
  }
  return ranges
}
