// A deterministic, contextual review of the confirmed Antonio checklist.
// No overall risk / authorship score and no classifier.
export const AI_REVIEW_TEXT_LIMIT = 32_000
export const ANTONIO_TEXT_LIMIT = AI_REVIEW_TEXT_LIMIT

const definitions = [
  ['sample', 'Text length', 'Counts submitted words, prose words, and sentence segments before and after contextual exclusions.'],
  ['phrase', 'Repeated phrasing', 'Looks for the same five or more consecutive words in at least three distinct prose sentences.'],
  ['sentence', 'Repeated sentences', 'Compares complete prose sentence segments by normalized words, including short sentences.'],
  ['opening', 'Repeated sentence openings', 'Compares the first three words of prose sentences that contain at least seven words.'],
  ['uniform', 'Similar sentence lengths', 'Checks whether at least 80% of comparable prose sentences are close to the median length.'],
  ['punctuation', 'Recurring punctuation', 'Looks for the same internal punctuation sequence in at least four prose sentences, excluding numeric and URL separators.'],
  ['shift', 'Change in sentence length', 'Compares adjacent groups of three complete prose sentences within the same uninterrupted prose block.'],
  ['quotation', 'Quoted text', 'Records visible quotation markers and known quoted ranges as context, not as a writing-pattern finding.'],
  ['format', 'Lists, headings and references', 'Records recognized lists, headings, code fences, citations, bibliographies, and supplied contextual ranges.'],
  ['predictability', 'Text predictability', 'Would require genuine token probability measurements from a specified language model.'],
  ['classifier', 'Trained detector', 'Would require a separately validated classifier on suitable writing samples.'],
  ['watermark', 'Text watermark', 'Would require a known watermark scheme and a compatible verification tool.'],
  ['history', 'Draft and edit history', 'Requires a genuine record of the writer’s drafts and edits, with its coverage and gaps.'],
]
const titles = new Map(definitions)
const wordSegmenters = new Map()
const sentenceSegmenters = new Map()
const wordCharacter = /[\p{L}\p{M}\p{N}]/u
const numberCharacter = /\p{N}/u
const punctuationMarks = /[,;:()—–，；：（）、،؛]/gu
const titlesEnding = /\b(?:Mr|Mrs|Ms|Mx|Dr|Dra|Prof|Profa|Sr|Sra|Srta|Sres|Jr|St|Mt|Rev|Gen|Capt|Lt|Hon|Sgt|Ing|Lic|Arq|Ud|Uds)\.$/iu
const abbreviationsEnding = /\b(?:e\.g|i\.e|p\.\s*ej|cf|vs|fig|approx|vol|pp|dept|núm|nro|pág|aprox|art)\.$/iu
const initialsEnding = /(?:^|\s)(?:\p{Lu}|p)\.$/u
const continuationAfterQuote = /(?:\.{3,}|…)[»”’"')\]]*$|[.!?。！？][»”’"')\]]+$/u
const knownHeading = /^(?:abstract|introduction|background|literature review|method(?:s|ology)?|materials and methods|results|discussion|analysis|conclusions?|recommendations?|references|bibliography|works cited|appendix(?:\s+[\p{L}\p{N}]+)?|acknowledg(?:e)?ments?|contents|summary|resumen|introducción|antecedentes|marco teórico|metodología|métodos|materiales y métodos|resultados|discusión|análisis|conclusiones?|recomendaciones|referencias|bibliografía|obras citadas|fuentes consultadas|anexo(?:\s+[\p{L}\p{N}]+)?|agradecimientos|índice)\s*:?$/iu
const maxFindingsPerPattern = 8

function localeFor(options) {
  const value = typeof options.language === 'string' ? options.language : options.locale
  return typeof value === 'string' && /^es(?:-|$)/i.test(value) ? 'es' : 'en'
}

function segmenter(cache, locale, granularity) {
  if (typeof Intl.Segmenter !== 'function') return null
  if (!cache.has(locale)) cache.set(locale, new Intl.Segmenter(locale, { granularity }))
  return cache.get(locale)
}

function tokens(value, offset = 0, locale = 'en') {
  const tokenizer = segmenter(wordSegmenters, locale, 'word')
  const pieces = tokenizer ? [...tokenizer.segment(value)].filter(piece => piece.isWordLike)
    : [...value.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{M}]+)*/gu)]
  const links = urlRanges(value)
  let linkIndex = 0
  const words = pieces.flatMap(piece => {
    const word = piece.segment ?? piece[0]
    while (linkIndex < links.length && links[linkIndex].end <= piece.index) linkIndex++
    const link = links[linkIndex]
    // A URL is one non-lexical unit, not a chain of independent prose
    // words. Do not count path components as repeated phrasing or length.
    if (link && piece.index < link.end && piece.index + word.length > link.start) return []
    return [{
      value: word.normalize('NFC').toLocaleLowerCase(locale).replaceAll('’', "'"),
      start: offset + piece.index,
      end: offset + piece.index + word.length,
    }]
  })
  return [...words, ...links.map(link => ({
    value: value.slice(link.start, link.end),
    start: offset + link.start, end: offset + link.end, link: true,
  }))].sort((a, b) => a.start - b.start)
}

const suggestions = {
  phrase: 'Check whether the repeated phrase helps precision or coherence. Revise only if the wording is needlessly repetitive.',
  sentence: 'Review whether the repeated sentence has an intentional rhetorical or explanatory purpose.',
  opening: 'Consider whether parallel sentence openings improve readability and emphasis.',
  uniform: 'Review the length distribution in context. Consistent sentence length can be entirely appropriate.',
  punctuation: 'Check punctuation for grammar and clarity. A recurring pattern may simply be intentional style.',
  shift: 'Check whether the change in rhythm fits the topic, argument, or passage structure.',
}
export function reviewSuggestion(key) {
  return Object.hasOwn(suggestions, key) ? suggestions[key] : ''
}
export function beginsWithSameWords(before, after, count = 3) {
  const opening = text => tokens(text).slice(0, count).map(word => word.value).join(' ')
  return opening(before) === opening(after)
}
export function preservesReviewWording(check, before, after) {
  if (check !== 'uniform' && check !== 'shift') return true
  const wording = text => tokens(text).map(word => word.value).join(' ')
  return wording(before) === wording(after)
}

function mergeRanges(ranges) {
  const result = []
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = result.at(-1)
    if (last && range.start < last.end) last.end = Math.max(last.end, range.end)
    else result.push({ start: range.start, end: range.end })
  }
  return result
}

function subtractRanges(start, end, exclusions) {
  const result = []
  let at = start
  for (const range of exclusions) {
    if (range.end <= at) continue
    if (range.start >= end) break
    if (range.start > at) result.push({ start: at, end: Math.min(range.start, end) })
    at = Math.max(at, range.end)
    if (at >= end) break
  }
  if (at < end) result.push({ start: at, end })
  return result
}

function trimRange(text, start, end) {
  const value = text.slice(start, end)
  const left = value.length - value.trimStart().length
  const right = value.trimEnd().length
  return right > left ? { start: start + left, end: start + right } : null
}

function regexRanges(text, regex) {
  return [...text.matchAll(regex)].map(match => ({ start: match.index, end: match.index + match[0].length }))
}

// Only matched quotation markers count. Straight single/double marks at word/number
// boundaries are treated conservatively so contractions and inch marks stay in prose.
function quoteRanges(text) {
  const found = []
  for (const [open, close] of [['“','”'], ['‘','’'], ['«','»'], ['「','」'], ['『','』'], ['"','"'], ["'","'"]]) {
    const stack = []
    const symmetric = open === close
    const needsBoundary = symmetric || open === '‘'
    for (let index = 0; index < text.length; index += 1) {
      const mark = text[index]
      if (mark !== open && mark !== close) continue
      const prev = text[index - 1] ?? ''
      const next = text[index + 1] ?? ''
      const insideWord = wordCharacter.test(prev) && wordCharacter.test(next)
      // A leading apostrophe in an abbreviated decade (e.g. '90s) is
      // not an opening quotation marker. Pairing it with a later
      // possessive apostrophe can hide the intervening genuine prose.
      const decade = (open === "'" || open === '‘') && /^\d{2}s(?:$|[^\p{L}\p{M}\p{N}])/iu.test(text.slice(index + 1, index + 5))
      const canOpen = mark === open && !decade && (!needsBoundary || (!wordCharacter.test(prev) && next && !/\s/u.test(next)))
      const canClose = mark === close && (!needsBoundary || (!insideWord && !wordCharacter.test(next)))
      if (canClose && stack.length) {
        const start = stack.pop()
        if (index > start + 1 && text.slice(start + 1, index).trim()) found.push({ start, end: index + 1 })
      } else if (canOpen && (!symmetric || !stack.length)) {
        stack.push(index)
      }
    }
  }
  return found
}

const bibliographyHeading = /^(?:references|bibliography|works cited|referencias|bibliografía|obras citadas|fuentes consultadas)\s*:?$/iu
const yearNotation = /^(?:\d{4}[a-z]?|n\.\s*d\.|s\.\s*f\.)(?:\s*,\s*(?:pp?\.|págs?\.|paras?\.)\s*\d+(?:\s*[-–—]\s*\d+)?)?$/iu
// Conservative author-year notation. This does not verify the source or
// claim to recognize every style of citation from unstructured text.
const citationAuthor = /^(?:[\p{Lu}][\p{L}\p{M}'’.-]*|(?:de|del|la|las|los|van|von|den|der|ten|ter|da|das|do|dos|di|du)|(?:et al\.)|(?:y|and|&))(?:[ \t]+(?:[\p{Lu}][\p{L}\p{M}'’.-]*|de|del|la|las|los|van|von|den|der|ten|ter|da|das|do|dos|di|du|et al\.|y|and|&))*$/u
function citationRanges(text) {
  return regexRanges(text, /\([^()\r\n]{1,240}\)/gu).filter(range => {
    const content = text.slice(range.start + 1, range.end - 1)
    return content.split(/\s*;\s*/u).every(part => {
      const comma = part.indexOf(',')
      return comma > 0 && /\p{Lu}/u.test(part.slice(0, comma)) && citationAuthor.test(part.slice(0, comma).trim()) &&
        yearNotation.test(part.slice(comma + 1).trim())
    })
  })
}
function isReferenceEntry(text) {
  const line = text.trim().replace(/^(?:\[\d+\]|\d+[.)])\s+/u, '')
  // A recognizable bibliographic author-initial prefix and publication year,
  // or publication marker following an author-like prefix. Generic prose
  // under a reference heading remains eligible for review.
  const author = /^(?:[\p{Lu}][\p{L}\p{M}'’.-]*(?:\s+[\p{Lu}][\p{L}\p{M}'’.-]*){0,3},\s*(?:\p{Lu}\.|[\p{Lu}][\p{L}\p{M}'’-]+))/u
  return author.test(line) && /(?:\b(?:1[5-9]\d{2}|20\d{2})[a-z]?\b|\bdoi\s*:|https?:\/\/)/iu.test(line)
}
function fencedRanges(lines) {
  const ranges = []
  let open = null
  for (const line of lines) {
    const match = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/u.exec(line.raw)
    if (!match) continue
    const { 1: marker, 2: rest } = match
    if (open) {
      if (marker[0] === open.marker[0] && marker.length >= open.marker.length && !rest.trim()) {
        ranges.push({ start: open.start, end: line.end })
        open = null
      }
    // An opening backtick fence cannot include backticks in its info string.
    } else if (marker[0] !== '`' || !rest.includes('`')) {
      open = { start: line.start, marker }
    }
  }
  // Unmatched fences are not enough evidence to suppress the rest of a draft.
  return ranges
}
function validContextRange(text, item) {
  if (!Number.isInteger(item?.start) || !Number.isInteger(item?.end) ||
      item.start < 0 || item.end <= item.start || item.end > text.length) return false
  // Reject offsets in the middle of a surrogate pair, not valid text selections.
  const splitsPair = at => at > 0 && at < text.length && /[\uD800-\uDBFF]/u.test(text[at - 1]) && /[\uDC00-\uDFFF]/u.test(text[at])
  return !splitsPair(item.start) && !splitsPair(item.end)
}
const contextReasons = {
  quotation: 'Quotation or blockquote markers',
  format: 'Recognized heading or list marker',
  citation: 'Recognized author–year citation notation',
  reference: 'Recognized bibliography entry in a reference section',
}
function contextRanges(text, options) {
  const automatic = [], manual = []
  const add = (range, kind, barrier = false, reason = contextReasons[kind]) => automatic.push({
    ...range, kind, source: 'automatic', reason, barrier,
  })
  const lines = [...text.matchAll(/[^\r\n]+/gu)].map(match => ({
    raw: match[0], start: match.index, end: match.index + match[0].length,
  })).filter(line => line.raw.trim())
  const fences = fencedRanges(lines)
  const inFence = range => fences.some(fence => range.start < fence.end && range.end > fence.start)
  for (const range of fences) add(range, 'format', true, 'Recognized matched Markdown code fence')
  const blockquotes = regexRanges(text, /^[ \t]*>+[ \t]*[^\r\n]+/gmu).filter(range => !inFence(range))
  const quotes = subtractRanges(0, text.length, fences).flatMap(part => quoteRanges(text.slice(part.start, part.end))
    .map(range => ({ start: part.start + range.start, end: part.start + range.end })))
  for (const range of mergeRanges([...quotes, ...blockquotes])) {
    add(range, 'quotation', blockquotes.some(block => block.start === range.start && block.end === range.end))
  }
  const numbers = lines.map(line => /^[ \t]*(\d{1,3})[.)][ \t]+\S/u.exec(line.raw))
  const lineRange = line => ({ start: line.start, end: line.end })
  let referenceSection = false, previousReference = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (inFence(line)) {
      previousReference = false
      continue
    }
    const heading = line.raw.trim().replace(/^#{1,6}[ \t]+/u, '').replace(/\s+#+$/u, '')
    if (bibliographyHeading.test(heading)) {
      referenceSection = true
      previousReference = false
      add(lineRange(line), 'format', true, 'Recognized bibliography heading')
      continue
    }
    if (/^[ \t]*#{1,6}[ \t]+\S/u.test(line.raw) || knownHeading.test(heading)) {
      referenceSection = false
      previousReference = false
      add(lineRange(line), 'format', true)
      continue
    }
    const reference = referenceSection && (isReferenceEntry(line.raw) ||
      (previousReference && /^[ \t]*(?:\r\n|\r|\n)[ \t]*$/u.test(text.slice(lines[index - 1].end, line.start)) && /^(?:doi\s*:|https?:\/\/doi\.org\/|https?:\/\/\S+\s*$)/iu.test(line.raw.trim())))
    previousReference = Boolean(reference)
    if (reference) {
      add(lineRange(line), 'reference', true)
      continue
    }
    if (/^[ \t]*[-+*•◦▪‣–—][ \t]+\S/u.test(line.raw)) {
      add(lineRange(line), 'format', true)
      continue
    }
    if (numbers[index]) {
      const number = Number(numbers[index][1])
      const previous = numbers[index - 1]
      const next = numbers[index + 1]
      if ((previous && Number(previous[1]) + 1 === number &&
            /^\s*$/u.test(text.slice(lines[index - 1].end, line.start))) ||
          (next && Number(next[1]) === number + 1 &&
            /^\s*$/u.test(text.slice(line.end, lines[index + 1].start)))) add(lineRange(line), 'format', true)
    }
  }
  for (const range of citationRanges(text)) if (!inFence(range)) add(range, 'citation')
  if (Array.isArray(options.exclusions)) {
    for (const item of options.exclusions) {
      if (!validContextRange(text, item) || !Object.hasOwn(contextReasons, item.kind)) continue
      manual.push({ start: item.start, end: item.end, kind: item.kind,
        source: 'manual', reason: 'User-marked contextual range',
        barrier: item.kind === 'format' || item.kind === 'reference' })
    }
  }
  const included = mergeRanges(Array.isArray(options.inclusions) ? options.inclusions.filter(item => validContextRange(text, item)) : [])
  const manuallyMarked = mergeRanges(manual)
  const restored = mergeRanges([...included, ...manuallyMarked])
  // Explicit user markings win over automatic labels; explicit inclusions
  // restore only automatic exclusions. Keep the source and exact offsets.
  const effective = [...automatic.flatMap(range => subtractRanges(range.start, range.end, restored)
    .map(part => ({ ...range, ...part }))), ...manual]
    .sort((a, b) => a.start - b.start || a.end - b.end)
  return {
    contexts: effective.map(({ barrier, ...entry }) => entry),
    quotes: mergeRanges(effective.filter(range => range.kind === 'quotation')),
    formats: mergeRanges(effective.filter(range => range.kind !== 'quotation')),
    barriers: mergeRanges(effective.filter(range => range.barrier)),
    citations: mergeRanges(effective.filter(range => range.kind === 'citation')),
  }
}

function sentenceSegments(text, start, end, locale, citations = []) {
  const value = text.slice(start, end)
  const urls = urlRanges(value).map(range => ({ start: start + range.start, end: start + range.end }))
  const splitter = segmenter(sentenceSegmenters, locale, 'sentence')
  const pieces = splitter ? splitter.segment(value)
    : value.matchAll(/[\s\S]+?(?:[.!?。！？…]+[»”’"')\]]*(?=\s|$)|$)/gu)
  const candidates = []
  for (const piece of pieces) {
    const raw = piece.segment ?? piece[0]
    const absolute = start + piece.index
    // Intl may leave adjacent sentences joined when the following draft
    // sentence begins with a lowercase letter. Reconsider explicit terminators,
    // then rejoin recognized abbreviations and quoted speech continuations.
    let cursor = 0
    for (const terminal of raw.matchAll(/[.!?。！？…]+[»”’"')\]]*(?=\s+[^\s])/gu)) {
      const cut = terminal.index + terminal[0].length
      const candidate = trimRange(text, absolute + cursor, absolute + cut)
      if (candidate) candidates.push(candidate)
      cursor = cut
    }
    const remainder = trimRange(text, absolute + cursor, absolute + raw.length)
    if (remainder) candidates.push(remainder)
  }
  const ranges = []
  for (const next of candidates) {
    const prior = ranges.at(-1)
    if (prior) {
      const previousText = text.slice(prior.start, prior.end)
      const upcoming = text.slice(next.start, next.end).replace(/^[¿¡“‘«"'(\[]*/u, '')
      const abbreviated = titlesEnding.test(previousText) || abbreviationsEnding.test(previousText) || initialsEnding.test(previousText) ||
        (/\b(?:No|Nº)\.$/iu.test(previousText) && /^\p{N}/u.test(upcoming))
      const inCitation = citations.some(range => prior.end > range.start && prior.end < range.end)
      const inUrl = urls.some(range => prior.end > range.start && prior.end < range.end)
      const dottedInitialism = /(?:^|[^\p{L}\p{N}])(?:[\p{Lu}]{1,3}\.\s*){2,}$/u.test(previousText)
      const spanishInitialism = /\b(?:EE|FF)\.$/u.test(previousText) && /^(?:UU|AA)\./u.test(upcoming)
      const obviousNewSentence = /^(?:I|We|You|He|She|They|It|This|That|These|Those|The|A|An|Then|However|Meanwhile|Finally|Next|Yo|Tú|Él|Ella|Nosotros|Ellos|Ellas|El|La|Los|Las|Un|Una|Este|Esta|Esto|Después|Luego|Entonces|Además|Sin embargo|Por último)(?=\s|[,:;]|$)/u.test(upcoming)
      const spacedInitial = /^(?:\p{Lu}{1,3}\.)(?:\s|$)/u.test(upcoming)
      const spacedTime = /\b\d+(?::\d{2})?\s+[ap]\.$/iu.test(previousText) && /^m\./iu.test(upcoming)
      const possibleShortAbbreviation = /(?:\b[ap]\.\s*m|\betc)\.$/iu.test(previousText)
      const shortAbbreviationContinuation = possibleShortAbbreviation && /^[\p{L}\p{N}]/u.test(upcoming) && !obviousNewSentence
      const initialismContinuation = dottedInitialism && /^[\p{L}\p{N}]/u.test(upcoming) && !obviousNewSentence
      // Multi-use titles also end legitimate sentences (Oak St., Jr., etc.).
      // Treat a clear discourse opening as a sentence break rather than
      // manufacturing one long sentence from these two short sentences.
      const multiUseEnding = /\b(?:St|Mt|Jr|approx|fig|vol|pp|dept|núm|nro|pág|aprox|art)\.$/iu.test(previousText)
      if (inCitation || inUrl || spanishInitialism || spacedTime || initialismContinuation || shortAbbreviationContinuation ||
          (abbreviated && /^[\p{L}\p{N}]/u.test(upcoming) && !(multiUseEnding && obviousNewSentence)) ||
          (continuationAfterQuote.test(previousText) && /^\p{Ll}/u.test(upcoming))) {
        // A capitalized token following an initialism may be a proper noun
        // continuation or a new sentence. Keep it readable, but do not use
        // that unresolved boundary for pattern measurements.
        if ((initialismContinuation || shortAbbreviationContinuation) && /^\p{Lu}/u.test(upcoming) && !spacedInitial) prior.uncertain = true
        prior.end = next.end
        continue
      }
    }
    ranges.push(next)
  }
  return ranges
}

// Count original whole tokens rather than retokenizing fragments. A manual
// exclusion that intersects a word makes that token ineligible, never two words.
function rangeTokens(wordTokens, start, end) {
  let low = 0, high = wordTokens.length
  while (low < high) {
    const at = (low + high) >>> 1
    if (wordTokens[at].start < start) low = at + 1
    else high = at
  }
  const found = []
  for (let i = low; i < wordTokens.length && wordTokens[i].start < end; i++) {
    if (wordTokens[i].end <= end) found.push(wordTokens[i])
  }
  return found
}
function proseBlocks(text, context, locale, wordTokens) {
  // Accept LF, CRLF and bare CR paragraph separators; don't reinterpret a
  // single CRLF as a blank line when the regex backtracks.
  const whitespaceBreaks = regexRanges(text, /(?:\r\n|\r(?!\n)|(?<!\r)\n)[ \t]*(?:\r\n|\r(?!\n)|(?<!\r)\n)(?:[ \t]*(?:\r\n|\r(?!\n)|(?<!\r)\n))*/gu)
  const blocked = mergeRanges([...whitespaceBreaks, ...context.barriers])
  const allExcluded = mergeRanges([...context.quotes, ...context.formats])
  const blocks = subtractRanges(0, text.length, blocked)
  const sentences = []
  let totalSentences = context.barriers.flatMap(range => sentenceSegments(text, range.start, range.end, locale, context.citations))
    .filter(range => rangeTokens(wordTokens, range.start, range.end).length).length
  let sequence = 0, incompleteSentences = 0, ambiguousSentences = 0
  for (const [block, span] of blocks.entries()) {
    for (const range of sentenceSegments(text, span.start, span.end, locale, context.citations)) {
      const originalWords = rangeTokens(wordTokens, range.start, range.end)
      if (!originalWords.length) continue
      totalSentences += 1
      sequence += 1
      const parts = subtractRanges(range.start, range.end, allExcluded).map(part => ({
        ...part, value: text.slice(part.start, part.end),
        words: rangeTokens(wordTokens, part.start, part.end),
      })).filter(part => part.words.length > 0)
      const words = parts.flatMap(part => part.words)
      if (!words.length) continue
      // A standalone URL remains visible and counts as one submitted
      // unit (not an inferred citation), but it cannot be compared as prose.
      const lexical = words.some(word => !word.link)
      const terminated = /[.!?。！？…]+[»”’"')\]\s]*$/u.test(text.slice(range.start, range.end))
      const comparable = lexical && terminated && !range.uncertain
      const complete = comparable && parts.length === 1 && parts[0].start === range.start && parts[0].end === range.end
      if (lexical && !terminated) incompleteSentences += 1
      if (lexical && range.uncertain) ambiguousSentences += 1
      sentences.push({ ...range, id: sentences.length, block, sequence, comparable, complete, parts, words })
    }
  }
  return { sentences, totalSentences, incompleteSentences, ambiguousSentences }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
function addGroup(groups, key, occurrence) {
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(occurrence)
}

function uniqueSentences(group) {
  return new Set(group.map(item => item.sentence)).size
}

function phraseGroups(sentences) {
  const fiveGrams = new Map()
  let eligible = 0
  for (const sentence of sentences) {
    let hadPhrase = false
    for (const [partIndex, part] of sentence.parts.entries()) {
      for (let start = 0; start + 4 < part.words.length; start += 1) {
        const window = part.words.slice(start, start + 5)
        if (window.some(word => word.link)) continue
        hadPhrase = true
        const key = window.map(word => word.value).join(' ')
        addGroup(fiveGrams, key, { sentence: sentence.id, part: partIndex, words: part.words, at: start })
      }
    }
    if (hadPhrase) eligible += 1
  }
  // Identical five-grams sharing the same aligned occurrence set belong to
  // one common passage. Merge contiguous token windows before making evidence.
  // This avoids quadratic phrase extension on long repeated passages.
  const alignments = new Map()
  for (const group of fiveGrams.values()) {
    const distinct = uniqueSentences(group)
    if (distinct < 2) continue
    const base = group[0].at
    const alignment = group.map(item => item.sentence + ':' + item.part + ':' + (item.at - base)).join('|')
    if (!alignments.has(alignment)) alignments.set(alignment, { base, count: distinct, group, windows: [] })
    alignments.get(alignment).windows.push({ start: base, end: base + 5 })
  }
  const canonical = []
  for (const { base, count, group, windows } of alignments.values()) {
    const combined = []
    for (const window of windows.sort((a, b) => a.start - b.start)) {
      const previous = combined.at(-1)
      if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end)
      else combined.push({ ...window })
    }
    for (const { start, end } of combined) {
      const left = start - base
      const right = end - base
      const ranges = group.map(item => ({
        sentence: item.sentence, start: item.words[item.at + left].start, end: item.words[item.at + right - 1].end,
      }))
      canonical.push({ count, ranges, length: end - start, occurrences: ranges.length })
    }
  }
  const ordered = canonical.sort((a, b) =>
    b.count - a.count || b.length - a.length || a.ranges[0].start - b.ranges[0].start)
  const kept = []
  for (const group of ordered) {
    const covered = kept.some(previous => previous.count === group.count && group.ranges.every(range =>
      previous.ranges.some(other => range.sentence === other.sentence && range.start >= other.start && range.end <= other.end)))
    if (!covered) kept.push(group)
  }
  return { eligible, groups: kept }
}

function urlRanges(value) {
  return regexRanges(value, /(?:\bhttps?:\/\/|\bwww\.)[^\s<>"“”]+/giu).map(range => {
    const url = value.slice(range.start, range.end)
    // Terminal punctuation is part of the containing sentence, not an internal
    // URL separator. Trim unmatched closing delimiters as well.
    let end = url.length
    let parentheses = 0, brackets = 0
    for (const mark of url) {
      if (mark === '(') parentheses++
      else if (mark === ')') parentheses--
      else if (mark === '[') brackets++
      else if (mark === ']') brackets--
    }
    while (end > 0) {
      const last = url[end - 1]
      if (/[.,;:!?]/u.test(last)) end--
      else if (last === ')' && parentheses < 0) { parentheses++; end-- }
      else if (last === ']' && brackets < 0) { brackets++; end-- }
      else break
    }
    return { start: range.start, end: range.start + end }
  })
}

function punctuationSequence(sentence) {
  const marks = []
  for (const part of sentence.parts) {
    const urls = urlRanges(part.value)
    for (const match of part.value.matchAll(punctuationMarks)) {
      const position = match.index
      if (urls.some(range => position >= range.start && position < range.end)) continue
      if (numberCharacter.test(part.value[position - 1] ?? '') && numberCharacter.test(part.value[position + 1] ?? '')) continue
      // Skip common parenthesized numeric values/year citations; their delimiters
      // are notation, not syntactic structure.
      if (match[0] === '(' && /^\(\s*[\p{N}.,:/–—-]+\s*\)/u.test(part.value.slice(position))) continue
      if (match[0] === ')' && /\(\s*[\p{N}.,:/–—-]+\s*\)$/u.test(part.value.slice(0, position + 1))) continue
      marks.push(match[0])
    }
  }
  return marks.join(' ')
}

function normalizedGroupEntries(groups) {
  return [...groups.entries()].map(([label, ranges]) => ({ label, ranges,
    count: uniqueSentences(ranges), occurrences: ranges.length }))
    .sort((a, b) => b.count - a.count || a.ranges[0].start - b.ranges[0].start)
}

export function reviewText(text, options = {}) {
  if (typeof text !== 'string' || text.length > AI_REVIEW_TEXT_LIMIT)
    throw new Error('Use text of up to 32,000 characters.')
  if (!options || typeof options !== 'object') options = {}
  const locale = localeFor(options)
  const wordTokens = tokens(text, 0, locale)
  const words = wordTokens.length
  const context = contextRanges(text, options)
  const { sentences, totalSentences, incompleteSentences, ambiguousSentences } = proseBlocks(text, context, locale, wordTokens)
  const proseWords = sentences.reduce((sum, item) => sum + item.words.length, 0)
  const complete = sentences.filter(sentence => sentence.complete)
  const comparable = sentences.filter(sentence => sentence.comparable)
  const contextWords = Math.max(0, words - proseWords)
  const links = wordTokens.filter(word => word.link).length
  const findings = []
  const outcomes = new Map()
  function check(key, state, reason, metrics) {
    outcomes.set(key, { state, reason, ...(metrics && { metrics }) })
  }
  function note(key, reason, ranges, kind = 'pattern', metrics) {
    const evidence = ranges.flatMap(range => range.parts ?? [range])
      .map(({ start, end }) => ({ start, end })).filter(range => range.end > range.start)
    // Keep every exact occurrence, including overlapping repetitions. The
    // renderer combines overlapping marks visually without changing the ranges.
    const exact = [...new Map(evidence.map(range => [range.start + ':' + range.end, range])).values()]
      .sort((a, b) => a.start - b.start || a.end - b.end)
    findings.push({ id: 'antonio-finding-' + (findings.length + 1), key, title: titles.get(key), reason,
      kind, ranges: exact, ...(metrics && { metrics }) })
  }
  check('sample', 'Measured', words + ' submitted words; ' + proseWords + ' prose words after recognized contextual exclusions; ' +
    sentences.length + ' prose-containing segments out of ' + totalSentences + ' submitted segments. ' +
    comparable.length + ' terminated prose segments with resolved boundaries are eligible for pattern comparisons; ' +
    complete.length + ' complete unexcluded prose segments are eligible for whole-sentence comparisons.' +
    (incompleteSentences ? ' ' + incompleteSentences + ' unterminated prose segment(s) were not used for pattern comparisons.' : '') +
    (ambiguousSentences ? ' ' + ambiguousSentences + ' segment(s) had unresolved abbreviation boundaries and were not used for pattern comparisons.' : '') +
    (links ? ' ' + links + ' recognized URL(s) count as one unit each; URLs are not repeated-phrase words and link-only segments are not compared as prose.' : '') +
    (complete.length < 6 ? ' The small sample limits length comparisons.' : ''),
    { words, proseWords, contextWords, totalSentences, eligibleSentences: sentences.length, comparableSentences: comparable.length, completeSentences: complete.length, incompleteSentences, ambiguousSentences, recognizedLinks: links })

  for (const [key, ranges, reason] of [
    ['quotation', context.quotes, 'Recognized quotation markers identify text to read in context. Quotation marks alone do not verify a source.'],
    ['format', context.formats, 'Recognized headings, lists, matched code fences, author–year citations, and bibliography entries identify text to read in context. Automatic recognition is conservative; citations do not verify sources.'],
  ]) {
    const metrics = { regions: ranges.length }
    if (ranges.length) {
      note(key, reason, ranges, 'context', metrics)
      check(key, 'Context noted', ranges.length + ' recognized region' + (ranges.length === 1 ? '. ' : 's. ') + reason, metrics)
    } else check(key, 'None found', 'No supported markers were recognized. Unmarked formatting or quotations may still be present.', metrics)
  }

  const phrasing = phraseGroups(comparable)
  const repeated = new Map(), openings = new Map(), punctuation = new Map()
  let visibleOpenings = 0
  for (const sentence of comparable) {
    const { words, parts } = sentence
    if (sentence.complete) addGroup(repeated, words.map(word => word.value).join(' '),
      { sentence: sentence.id, start: sentence.start, end: sentence.end })
    if (words.filter(word => !word.link).length >= 7 && parts[0].start === sentence.start && parts[0].words.length >= 3 &&
        !parts[0].words.slice(0, 3).some(word => word.link)) {
      visibleOpenings += 1
      const start = parts[0].words.slice(0, 3)
      addGroup(openings, start.map(word => word.value).join(' '),
        { sentence: sentence.id, start: start[0].start, end: start[2].end })
    }
    const marks = punctuationSequence(sentence)
    if (marks) addGroup(punctuation, marks, { sentence: sentence.id, start: sentence.start, end: sentence.end, parts: sentence.parts })
  }

  const configurations = [
    { key: 'phrase', groups: phrasing.groups, minimum: 3, eligible: phrasing.eligible,
      required: 'prose sentences containing five consecutive unexcluded words',
      describe: item => 'The same ' + item.length + '-word phrase occurs in ' + item.count + ' sentences (' + item.occurrences + ' occurrences). Shared terminology or deliberate emphasis can explain repetition.' },
    { key: 'sentence', groups: normalizedGroupEntries(repeated), minimum: 2, eligible: complete.length,
      required: 'complete unexcluded prose sentence segments',
      describe: item => {
        const original = item.ranges.map(range => text.slice(range.start, range.end).trim())
        return (new Set(original).size === 1 ? 'The same sentence text' : 'The same normalized sentence wording (capitalization or punctuation may differ)') +
          ' appears in ' + item.count + ' sentences. The repetition may be intentional.'
      } },
    { key: 'opening', groups: normalizedGroupEntries(openings), minimum: 3, eligible: visibleOpenings,
      required: 'prose sentences of seven or more prose words with an unexcluded opening that does not contain a URL',
      describe: item => item.count + ' eligible sentences start with the same three words. Parallel structure may be intentional.' },
    { key: 'punctuation', groups: normalizedGroupEntries(punctuation), minimum: 4, eligible: comparable.length,
      required: 'comparable prose sentences with resolved boundaries',
      describe: item => item.count + ' sentences share the internal punctuation sequence “' + item.label + '”. Genre and grammatical structure may explain this.' },
  ]
  for (const { key, groups, minimum, eligible, required, describe } of configurations) {
    const matches = groups.filter(group => group.count >= minimum)
    const partials = groups.filter(group => group.count >= Math.max(2, minimum - 1) && group.count < minimum)
    const shown = (matches.length ? matches : partials).slice(0, maxFindingsPerPattern)
    const relevant = (matches.length ? matches : partials).length
    const metrics = { eligible, threshold: minimum, matchingGroups: matches.length,
      nearMatchingGroups: partials.length, displayedGroups: shown.length }
    const contextOnly = key === 'punctuation' && matches.length > 0 && matches.every(item => item.label === ',' || item.label === '，' || item.label === '،')
    for (const group of shown) {
      const simpleComma = key === 'punctuation' && [',', '，', '،'].includes(group.label)
      const full = group.count >= minimum
      const kind = simpleComma ? 'context' : full ? 'pattern' : 'partial'
      note(key, describe(group) + (!full ? ' The threshold is ' + minimum + ' distinct sentences.' : '') +
        (simpleComma ? ' A single recurring comma is common punctuation, so this is contextual only.' : ''),
        group.ranges, kind, { sentences: group.count, occurrences: group.occurrences, threshold: minimum,
          ...(group.length && { phraseWords: group.length }) })
    }
    const omitted = Math.max(0, relevant - shown.length)
    const displayNote = omitted ? ' Showing ' + shown.length + ' of ' + relevant + ' groups.' : ''
    if (eligible < minimum) {
      check(key, 'Limited sample', 'Only ' + eligible + ' eligible sentences; this check needs at least ' + minimum + ' ' + required + '.' + displayNote, metrics)
    } else if (contextOnly) {
      check(key, 'Context noted', 'Matched recurring single-comma punctuation, a common feature of ordinary prose.' + displayNote, metrics)
    } else if (matches.length) {
      check(key, 'Pattern found', matches.length + ' group' + (matches.length === 1 ? ' meets' : 's meet') +
        ' the threshold of ' + minimum + ' distinct sentences. Examine context before deciding whether any change is useful.' + displayNote, metrics)
    } else if (partials.length) {
      check(key, 'Partial match', partials.length + ' group' + (partials.length === 1 ? ' approaches' : 's approach') +
        ' but does not meet the threshold of ' + minimum + ' distinct sentences.' + displayNote, metrics)
    } else {
      check(key, 'None found', 'No detected group meets or approaches the threshold of ' + minimum + ' distinct sentences.', metrics)
    }
  }

  const sizes = complete.map(sentence => sentence.words.length)
  if (sizes.length >= 6) {
    const typical = median(sizes)
    const tolerance = Math.max(1, typical * 0.12)
    const similar = complete.filter(sentence => Math.abs(sentence.words.length - typical) <= tolerance)
    const share = similar.length / sizes.length
    const metrics = { eligible: sizes.length, lengths: sizes, median: typical, tolerance,
      similar: similar.length, fraction: share, threshold: 0.8 }
    const reason = similar.length + ' of ' + sizes.length + ' complete prose sentences are within ' +
      Number(tolerance.toFixed(2)) + ' words of the ' + typical + '-word median. Consistent sentence length can reflect a normal writing style.'
    if (share >= 0.8) note('uniform', reason, similar, 'pattern', metrics)
    else if (share >= 0.7) note('uniform', reason + ' The threshold is 80%.', similar, 'partial', metrics)
    check('uniform', share >= 0.8 ? 'Pattern found' : share >= 0.7 ? 'Partial match' : 'None found',
      reason + ' The threshold is 80%; partially excluded sentences are not counted.', metrics)
  } else check('uniform', 'Limited sample', 'Only ' + sizes.length + ' complete prose sentences; six are needed for a length-distribution comparison.', { eligible: sizes.length, lengths: sizes, minimum: 6 })

  // No artificial comparisons across headings, lists, blank-line section
  // boundaries, quoted passages, or other interruptions in comparable prose.
  const runs = []
  for (const sentence of sentences) {
    if (!sentence.complete) continue
    const last = runs.at(-1)
    if (last && last.at(-1).block === sentence.block && last.at(-1).sequence + 1 === sentence.sequence) last.push(sentence)
    else runs.push([sentence])
  }
  let comparisons = 0
  const shifts = []
  for (const run of runs) {
    for (let at = 3; at <= run.length - 3; at += 1) {
      comparisons += 1
      const before = run.slice(at - 3, at)
      const after = run.slice(at, at + 3)
      const previousMedian = median(before.map(sentence => sentence.words.length))
      const nextMedian = median(after.map(sentence => sentence.words.length))
      const difference = Math.abs(previousMedian - nextMedian)
      if (Math.max(previousMedian, nextMedian) >= 2 * Math.min(previousMedian, nextMedian) && difference >= 7)
        shifts.push({ before, after, previousMedian, nextMedian, difference })
    }
  }
  shifts.sort((a, b) => b.difference - a.difference || a.before[0].start - b.before[0].start)
  // Adjacent overlapping windows often describe one boundary. Keep the clearest
  // non-overlapping evidence while reporting the actual number of windows tested.
  const selectedShifts = []
  for (const shift of shifts) {
    if (selectedShifts.some(other => shift.before[0].start < other.after.at(-1).end &&
      shift.after.at(-1).end > other.before[0].start)) continue
    selectedShifts.push(shift)
  }
  const shiftMetrics = { eligible: complete.length, comparisons, matchingWindows: shifts.length,
    distinctDisplayed: Math.min(maxFindingsPerPattern, selectedShifts.length), minimumDifference: 7, minimumRatio: 2 }
  for (const shift of selectedShifts.slice(0, maxFindingsPerPattern)) {
    note('shift', 'Within an uninterrupted prose block, the median changes from ' +
      shift.previousMedian + ' to ' + shift.nextMedian + ' words between two neighboring three-sentence groups. A topic or rhetorical transition may explain it.',
    [...shift.before, ...shift.after], 'pattern',
    { beforeMedian: shift.previousMedian, afterMedian: shift.nextMedian, difference: shift.difference,
      boundary: shift.after[0].start, beforeLengths: shift.before.map(sentence => sentence.words.length),
      afterLengths: shift.after.map(sentence => sentence.words.length) })
  }
  check('shift', !comparisons ? 'Limited sample' : shifts.length ? 'Pattern found' : 'None found',
    !comparisons ? 'No uninterrupted block provides two adjacent groups of three complete comparable prose sentences.'
      : comparisons + ' neighboring group comparisons; ' + shifts.length +
      ' meet both the twofold median ratio and seven-word difference thresholds. Comparisons do not cross blank-line, formatting, or partially excluded sentence boundaries.' +
      (selectedShifts.length > maxFindingsPerPattern ? ' Showing ' + maxFindingsPerPattern + ' of ' + selectedShifts.length + ' distinct boundaries.' : ''), shiftMetrics)

  check('predictability', 'Unavailable', 'No token-probability analysis was performed. This requires a specified model and a validated measurement method.')
  check('classifier', 'Unavailable', 'The general AI detector was removed. No trained classifier was run or inferred from these observations.')
  check('watermark', 'Unavailable', 'No watermark was checked; the exact generator-specific scheme and compatible verifier would be required.')
  check('history', 'Unavailable', 'Text alone does not establish draft history. Consult genuine recorded revisions separately and account for missing or unrecorded work.')

  return { words, sentences: sentences.length, proseWords, totalSentences, findings, contexts: context.contexts,
    checks: definitions.map(([key, title, description]) => ({ key, title, description, ...outcomes.get(key) })) }
}

// Split at exact UTF-16 offsets. Overlapping ranges have multiple identifiers;
// invalid ranges are ignored without changing or duplicating the original text.
export function reviewHighlights(text, findings = []) {
  const boundaries = new Map()
  const at = point => {
    if (!boundaries.has(point)) boundaries.set(point, [])
    return boundaries.get(point)
  }
  for (const finding of findings) {
    for (const range of finding.ranges ?? []) {
      const { start, end } = range
      if (!validContextRange(text, range)) continue
      at(start).push([finding.id, 1])
      at(end).push([finding.id, -1])
    }
  }
  at(text.length)
  const parts = []
  const active = new Map()
  let start = 0
  for (const [point, events] of [...boundaries].sort((a, b) => a[0] - b[0])) {
    if (point > start) parts.push({ text: text.slice(start, point), ids: [...active.keys()] })
    for (const [id, change] of events) {
      const count = (active.get(id) ?? 0) + change
      if (count) active.set(id, count)
      else active.delete(id)
    }
    start = point
  }
  return parts
}
