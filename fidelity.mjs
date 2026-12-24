const linkPattern = /\b(?:https?:\/\/|www\.)[^\s<>"'“”‘’\[\]{}]+/giu
const numberPattern = /(?<![\p{L}\p{N}_])[+−-]?(?:\p{Sc}[ \u00a0]?)?\p{Nd}+(?:(?:[.,:/–−-]\p{Nd}+)|(?:[ \u00a0\u202f]\p{Nd}{3}(?!\p{Nd})))*(?:[ \u00a0]?[‰%])?(?![\p{L}\p{N}_])/gu
const quotePattern = /“[^”]+”|«[^»]+»|„[^“]+“|(?<![\p{L}\p{N}])‘(?:[^’]|’(?=[\p{L}\p{N}]))+?’(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(?:[^']|'(?=[\p{L}\p{N}]))+?'(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])"[^"]+"(?![\p{L}\p{N}])|「[^」]+」|『[^』]+』/gu
const citationPattern = /\[(?:\d+(?:[ \t]*[,;–-][ \t]*\d+)*|\^[\w-]+|@[\w:.+-]+)\]|\(\p{Lu}(?:[^()\r\n]{0,120},[ \t]*(?:18|19|20|21)\d{2}[a-z]?(?:[ \t]*[,;][^()\r\n]{1,80})?|[\p{L}\p{M}'’.-]{1,64}[ \t]+\d{1,4}(?:[–-]\d{1,4})?)\)/gu

// Deliberately conservative, finite lexical checks. These protect obvious
// detail changes but do NOT establish semantic equivalence. The independent
// comparison in the rewrite service also reviews actors, scope and claims.
const numberWords = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciséis|diecisiete|dieciocho|diecinueve|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|mil|millón|millones'
const quantityUnits = 'dollars?|dólares?|dólar|euros?|pounds?|pesos?|yen|usd|eur|mxn|cad|gbp|jpy|kilograms?|kilogramos?|kg|grams?|gramos?|g|milligrams?|miligramos?|mg|tonnes?|tons?|toneladas?|lbs?|ounces?|onzas?|oz|kilomet(?:er|re)s?|kilómetros?|km|centimet(?:er|re)s?|centímetros?|cm|millimet(?:er|re)s?|milímetros?|mm|met(?:er|re)s?|metros?|m|miles?|millas?|lit(?:er|re)s?|litros?|ml|millilit(?:er|re)s?|mililitros?|l|hours?|horas?|hrs?|minutes?|minutos?|mins?|seconds?|segundos?|secs?|days?|días?|weeks?|semanas?|months?|meses?|years?|años?|degrees?|grados?|°[cf]|%|percent|por ciento'
const tokenExact = patterns => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${patterns})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu')
const numberWordPattern = tokenExact(numberWords)
const quantityPattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])((?:[+−-]?\\p{Nd}+(?:[.,:]\\p{Nd}+)*)|(?:${numberWords}))[ \\u00a0\\u202f]*(${quantityUnits})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu')
const unitAliases = new Map(Object.entries({ dollars:'dollar', 'dólar':'dollar', 'dólares':'dollar', euros:'euro', pesos:'peso', pounds:'pound', kilograms:'kg', kilogram:'kg', kilogramos:'kg', kilogramo:'kg', grams:'g', gram:'g', gramos:'g', gramo:'g', milligrams:'mg', milligram:'mg', miligramos:'mg', miligramo:'mg', hours:'hour', hora:'hour', horas:'hour', hr:'hour', hrs:'hour', minutes:'minute', minuto:'minute', minutos:'minute', min:'minute', mins:'minute', seconds:'second', segundo:'second', segundos:'second', sec:'second', secs:'second', days:'day', 'día':'day', 'días':'day', weeks:'week', semana:'week', semanas:'week', months:'month', mes:'month', meses:'month', years:'year', año:'year', años:'year', percent:'%', 'por ciento':'%' }))
const negationPattern = tokenExact("not|no|never|neither|nor|without|cannot|nunca|jamás|ni|sin|tampoco|ningún|ninguna|ninguno|ningunas|ningunos|[\\p{L}]+n['’]t")
const modality = [
  ['possibility', tokenExact('may|might|could|possibly|perhaps|maybe|podría|podrían|quizás|quizá|posiblemente|tal vez')],
  ['requirement', tokenExact('must|debe|deben')],
  ['recommendation', tokenExact('should|ought|debería|deberían')],
  ['certainty', tokenExact('definitely|certainly|necessarily|seguramente|definitivamente|necesariamente')],
  ['likelihood', tokenExact('probably|likely|probablemente')],
]
const normalized = text => text.normalize('NFC').toLowerCase()
function quantitySignatures(text) {
  return [...text.matchAll(quantityPattern)].map(match => {
    const unit = normalized(match[2])
    return normalized(match[1]) + ' ' + (unitAliases.get(unit) ?? unit)
  })
}
function semanticMarkers(text) {
  const plain = text.replace(linkPattern, ' ')
  return {
    quantities: quantitySignatures(plain),
    numberWords: matches(plain, numberWordPattern).map(normalized),
    negations: matches(plain, negationPattern).map(() => 'negative expression'),
    modalities: modality.flatMap(([kind, pattern]) => matches(plain, pattern).map(() => kind)),
  }
}
function nameCandidates(text) {
  const result = new Set()
  const plain = text.replace(linkPattern, ' ')
  for (const match of plain.matchAll(/(?<![\p{L}\p{M}\p{N}_])\p{Lu}{2,}(?:[-\p{Lu}\p{N}]+)?(?![\p{L}\p{M}\p{N}_])/gu)) result.add(match[0])
  for (const match of plain.matchAll(/(?<![\p{L}\p{M}\p{N}_])\p{Lu}[\p{Ll}\p{M}]+(?:[ \t]+\p{Lu}[\p{Ll}\p{M}]+)+(?![\p{L}\p{M}\p{N}_])/gu)) result.add(match[0])
  // Mid-sentence title case is a useful (imperfect) cue for names. The same
  // candidate may move to a sentence opening; compare occurrences everywhere.
  for (const match of plain.matchAll(/(?<![\p{L}\p{M}\p{N}_])\p{Lu}[\p{Ll}\p{M}]{2,}(?![\p{L}\p{M}\p{N}_])/gu)) {
    const before = plain.slice(0, match.index).trimEnd()
    if (before && !/[.!?。！？\n\r“"«(:\-—]$/u.test(before) && !/[\r\n]/u.test(plain.slice(before.length, match.index))) result.add(match[0])
  }
  return result
}

export function splitTrailingCitation(text) {
  let start = text.length
  for (const citation of [...text.matchAll(citationPattern)].reverse()) {
    const after = text.slice(citation.index + citation[0].length, start)
    if (start === text.length ? !/^[.!?。！？…]*$/u.test(after) : !/^[ \t]*$/u.test(after)) break
    start = citation.index
  }
  const body = text.slice(0, start).trimEnd()
  return { body, suffix: start < text.length ? text.slice(body.length) : '' }
}

export function preserveTermList(value) {
  if (typeof value !== 'string') return []
  return [...new Set(value.split(/\r\n|[\r\n]/u).map(line => line.trim()).filter(Boolean))]
}

function cleanLink(match) {
  let link = match.replace(/[.,;:!?]+$/u, '')
  const open = link.split('(').length - 1
  const close = link.split(')').length - 1
  for (let i = open; i < close && link.endsWith(')'); i++) link = link.slice(0, -1)
  return link
}

function matches(text, pattern) {
  return [...text.matchAll(pattern)].map(match => match[0])
}

function details(text) {
  return {
    links: matches(text, linkPattern).map(cleanLink),
    numbers: matches(text.replace(linkPattern, ' '), numberPattern),
    quotes: matches(text, quotePattern),
    citations: matches(text, citationPattern),
    invisible: matches(text, /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu),
  }
}

export function exactTermPattern(term) {
  const wordCharacters = String.raw`[\p{L}\p{M}\p{N}_]`
  const start = /^[\p{L}\p{M}\p{N}_]/u.test(term) ? `(?<!${wordCharacters})` : ''
  const end = /[\p{L}\p{M}\p{N}_]$/u.test(term) ? `(?!${wordCharacters})` : ''
  const literal = term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`${start}${literal}${end}`, 'gu')
}

function countExact(text, term) {
  return Array.from(text.matchAll(exactTermPattern(term))).length
}

export function keywordChanges(original, revision, terms) {
  return terms.flatMap(term => {
    const expected = countExact(original, term)
    const actual = countExact(revision, term)
    return actual === expected ? [] : [{ term, expected, actual }]
  })
}

export function protectedLiterals(text, preserveTerms = '') {
  const explicit = preserveTermList(preserveTerms).filter(term => countExact(text, term) > 0)
  return [...new Set([...explicit, ...Object.values(details(text)).flat(), ...matches(text, quantityPattern), ...matches(text, numberWordPattern), ...nameCandidates(text)])]
}

function tally(values) {
  const counts = new Map()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return counts
}

function missing(before, after) {
  return [...before].filter(([value, count]) => (after.get(value) ?? 0) < count).map(([value]) => value)
}

function report(label, values) {
  const formatted = values.slice(0, 5).map(value => {
    const compact = value.replace(/\s+/gu, ' ')
    const characters = Array.from(compact)
    return characters.length > 90 ? `${characters.slice(0, 90).join('')}…` : compact
  })
  return `${label}: ${formatted.join(', ')}${values.length > 5 ? ', …' : ''}`
}

export function checkFidelity(original, revision, preserveTerms = '') {
  if (original === revision) return []
  const before = details(original)
  const after = details(revision)
  const warnings = []
  const changedTerms = keywordChanges(original, revision, preserveTermList(preserveTerms))
  const fewer = changedTerms.filter(change => change.actual < change.expected)
  const extra = changedTerms.filter(change => change.actual > change.expected)
  if (fewer.length) warnings.push(report('Protected terms missing or used fewer times', fewer.map(change => change.term)))
  if (extra.length) warnings.push(report('Protected terms added or repeated', extra.map(change => change.term)))

  for (const [key, label] of [
    ['numbers', 'Numbers'], ['links', 'Links'], ['quotes', 'Quoted text'], ['citations', 'Citation markers'], ['invisible', 'Invisible control characters'],
  ]) {
    const start = tally(before[key])
    const end = tally(after[key])
    const removed = missing(start, end)
    const added = missing(end, start)
    const display = values => key === 'invisible' ? values.map(value => 'U+' + value.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')) : values
    if (removed.length) warnings.push(report(`${label} to check from the source`, display(removed)))
    if (added.length) warnings.push(report(`${label} added or repeated in the revision`, display(added)))
  }
  const originalSignals = semanticMarkers(original)
  const revisedSignals = semanticMarkers(revision)
  for (const [key, label] of [
    ['quantities', 'Quantities and units'], ['numberWords', 'Written-out numbers'],
    ['negations', 'Negation markers'], ['modalities', 'Modality markers'],
  ]) {
    const start = tally(originalSignals[key]), end = tally(revisedSignals[key])
    const changed = [...missing(start, end), ...missing(end, start)]
    if (changed.length) warnings.push(report(`${label} changed`, [...new Set(changed)]))
  }
  const nameChanges = keywordChanges(original, revision, [...new Set([...nameCandidates(original), ...nameCandidates(revision)])])
  if (nameChanges.length) warnings.push(report('Possible names or acronyms changed', nameChanges.map(change => change.term)))
  return warnings
}

export function spansForKeywords(text, terms) {
  const found = terms.flatMap(term => Array.from(text.matchAll(exactTermPattern(term)),
    match => ({ start: match.index, end: match.index + term.length }))).sort((a, b) => a.start - b.start)
  const spans = []
  for (const span of found) {
    const previous = spans.at(-1)
    if (previous && previous.end > span.start) previous.end = Math.max(previous.end, span.end)
    else spans.push(span)
  }
  return spans
}
