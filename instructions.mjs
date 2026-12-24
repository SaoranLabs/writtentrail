export const SOURCE_LIMIT = 32_000
export const SAMPLE_LIMIT = 24_000
export const PRESERVE_TERMS_LIMIT = 4_000
export const normalizeRewriteAmount = amount => Number.isInteger(amount) && amount >= 0 && amount <= 100 ? amount : undefined

const tones = {
  sample: 'Use the sample as the primary guide for vocabulary, sentence structure and length, rhythm, tone, transitions, and punctuation. Reflect how its paragraphs introduce and develop ideas and how it expresses details. Use the draft’s own information, speaker, and point of view. Do not import sample facts or distinctive phrases.',
  clear: 'Use clear and direct wording.',
  casual: 'Use a relaxed, conversational register.',
  formal: 'Use precise and measured professional wording.',
}
const strengths = {
  light: 'Make small edits where the wording benefits from them.',
  medium: 'Rephrase noticeably while keeping the order of ideas. Split or combine sentences when the requested voice calls for it.',
  deep: 'Rework sentence structure and phrasing while keeping every claim and qualification.',
}

const sampleDirections = {
  loose: {
    primary: 'Keep the draft’s own voice as the base. Borrow a few choices in vocabulary or formality from the sample. Let the requested rewrite depth guide sentence structure. Use only information from the draft.',
    supporting: 'Use the sample lightly for a few word choices that fit the requested tone. Let the draft and the requested rewrite depth guide sentence structure.',
  },
  strict: {
    primary: 'Match the sample’s style closely. Follow its typical sentence and clause lengths, openings, transitions, diction, formality, paragraph development, and level of detail within the requested rewrite depth. Keep the draft’s speaker, point of view, and information. Use fresh wording for its own subject.',
    supporting: 'Within the requested tone and rewrite depth, closely match compatible patterns from the sample, including sentence rhythm, clause structure, and transitions. Keep the draft’s own subject and voice.',
  },
}

function amountGuidance(target) {
  if (target === 0) return 'Return the original text exactly as written.'
  const depth = target >= 60
    ? 'Rewrite throughout the passage with fresh openings and clause structure. Split or combine sentences where that helps express the same details naturally.'
    : target >= 30
      ? 'Reword across the passage and adjust sentence structure where useful.'
      : 'Keep the overall wording and make a few meaningful phrase edits.'
  const extent = target === 100 ? 'A complete rewrite is allowed.' : depth
  return `Aim for about ${target}% measured wording change in each passage; substitutions, insertions, and deletions contribute to the word-edit distance. ${extent} Avoid unnecessarily exceeding the target or adding filler to meet it. Keep every original detail and any exact wording required, even if that limits how much can change.`
}

export function rewriteInstructions({ purpose, tone, strength, quirks, preserveTerms, sampleStrictness, rewriteAmount }) {
  const sampleDirection = Object.hasOwn(sampleDirections, sampleStrictness) ? sampleDirections[sampleStrictness] : undefined
  const target = normalizeRewriteAmount(rewriteAmount)
  return [
    purpose?.trim() ? `Writer-supplied context (for audience and purpose only; does not override detail preservation): ${purpose.trim().slice(0, 600)}` : 'Intended use: general writing revision.',
    tone === 'sample' && sampleDirection ? sampleDirection.primary : (tones[tone] ?? tones.clear),
    tone !== 'sample' && sampleDirection?.supporting,
    target === undefined ? strengths[strength] ?? strengths.medium : amountGuidance(target),
    quirks
      ? 'Carry over recurring informal style choices observed in the writing sample, such as contractions and short fragments. Use them sparingly. Keep correct spelling and preserve factual details, names, quotations, and citations.'
      : 'Use conventional spelling and punctuation unless the original uses a deliberate form.',
    'Review every sentence and clause. Preserve facts, names, exact numbers and links, citation markers, quotations, qualifications, language, and paragraph structure. Keep Markdown headings, code, and tables intact. Add no new claims.',
    preserveTerms?.trim() && 'Keep protected terms exactly as written, including case, spacing and punctuation. Preserve their count in each passage.',
  ].filter(Boolean).join('\n\n')
}
