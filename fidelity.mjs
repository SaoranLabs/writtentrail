const linkPattern = /\b(?:https?:\/\/|www\.)[^\s<>"'“”‘’\[\]{}]+/giu
const numberPattern = /(?<![\p{L}\p{N}_])[+−-]?(?:\p{Sc}[ \u00a0]?)?\p{Nd}+(?:(?:[.,:/–−-]\p{Nd}+)|(?:[ \u00a0\u202f]\p{Nd}{3}(?!\p{Nd})))*(?:[ \u00a0]?[‰%])?(?![\p{L}\p{N}_])/gu
const quotePattern = /“[^”]+”|«[^»]+»|„[^“]+“|(?<![\p{L}\p{N}])‘(?:[^’]|’(?=[\p{L}\p{N}]))+?’(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(?:[^']|'(?=[\p{L}\p{N}]))+?'(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])"[^"]+"(?![\p{L}\p{N}])|「[^」]+」|『[^』]+』/gu
const citationPattern = /\[(?:\d+(?:[ \t]*[,;–-][ \t]*\d+)*|\^[\w-]+|@[\w:.+-]+)\]|\(\p{Lu}(?:[^()\r\n]{0,120},[ \t]*(?:18|19|20|21)\d{2}[a-z]?(?:[ \t]*[,;][^()\r\n]{1,80})?|[\p{L}\p{M}'’.-]{1,64}[ \t]+\d{1,4}(?:[–-]\d{1,4})?)\)/gu

// Deliberately finite lexical checks. These flag possible detail changes but
// do NOT establish semantic equivalence. The separate same-model comparison
// in the rewrite service and the author's review are still necessary.
const numberWords = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciséis|diecisiete|dieciocho|diecinueve|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|mil|millón|millones'
const MAX_FIDELITY_TERMS = 128
const quantityUnits = 'dollars?|dólares?|dólar|euros?|pounds?|pesos?|yen|usd|eur|mxn|cad|gbp|jpy|kilograms?|kilogramos?|kg|grams?|gramos?|g|milligrams?|miligramos?|mg|tonnes?|tons?|toneladas?|lbs?|ounces?|onzas?|oz|kilomet(?:er|re)s?|kilómetros?|km|centimet(?:er|re)s?|centímetros?|cm|millimet(?:er|re)s?|milímetros?|mm|met(?:er|re)s?|metros?|m|miles?|millas?|lit(?:er|re)s?|litros?|ml|millilit(?:er|re)s?|mililitros?|l|hours?|horas?|hrs?|minutes?|minutos?|mins?|seconds?|segundos?|secs?|days?|días?|weeks?|semanas?|months?|meses?|years?|años?|degrees?|grados?|°[cf]|%|percent|por ciento'
const tokenExact = patterns => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${patterns})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu')
const numberWordPattern = tokenExact(numberWords)
// Weekdays are factual details, including the lower-case Spanish spellings
// that the proper-name heuristic misses. Canonicalize spelling and case.
const weekdayAliases = new Map([
  ['monday','monday'],['lunes','monday'],['tuesday','tuesday'],['martes','tuesday'],
  ['wednesday','wednesday'],['miércoles','wednesday'],['miercoles','wednesday'],
  ['thursday','thursday'],['jueves','thursday'],['friday','friday'],['viernes','friday'],
  ['saturday','saturday'],['sábado','saturday'],['sabado','saturday'],
  ['sunday','sunday'],['domingo','sunday'],
])
const weekdayPattern = tokenExact([...weekdayAliases.keys()].join('|'))
const quantityPattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])((?:[+−-]?\\p{Nd}+(?:[.,:]\\p{Nd}+)*)|(?:${numberWords}))[ \\u00a0\\u202f]*(${quantityUnits})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu')
const unitAliases = new Map(Object.entries({ dollars:'dollar', 'dólar':'dollar', 'dólares':'dollar', euros:'euro', pesos:'peso', pounds:'pound', kilograms:'kg', kilogram:'kg', kilogramos:'kg', kilogramo:'kg', grams:'g', gram:'g', gramos:'g', gramo:'g', milligrams:'mg', milligram:'mg', miligramos:'mg', miligramo:'mg', hours:'hour', hora:'hour', horas:'hour', hr:'hour', hrs:'hour', minutes:'minute', minuto:'minute', minutos:'minute', min:'minute', mins:'minute', seconds:'second', segundo:'second', segundos:'second', sec:'second', secs:'second', days:'day', 'día':'day', 'días':'day', weeks:'week', semana:'week', semanas:'week', months:'month', mes:'month', meses:'month', years:'year', año:'year', años:'year', percent:'%', 'por ciento':'%' }))
const negationPattern = tokenExact("not|no|never|neither|nor|without|cannot|nunca|jamás|ni|sin|tampoco|ningún|ninguna|ninguno|ningunas|ningunos|[\\p{L}]+n['’]t")
const modality = [
  ['possibility', tokenExact('may|might|could|possibly|perhaps|maybe|podría|podrían|quizás|quizá|posiblemente|tal vez')],
  ['requirement', tokenExact('must|debe|deben')],
  ['recommendation', tokenExact('should|ought|debería|deberían')],
  ['certainty', tokenExact('definitely|certainly|necessarily|seguramente|definitivamente|necesariamente')],
  ['likelihood', tokenExact('probably|likely|probablemente')],
  ['approximation', tokenExact('approximately|roughly|aproximadamente|alrededor de|más o menos')],
  ['restriction', tokenExact('only|solely|exclusively|solamente|únicamente|exclusivamente')],
  ['universality', tokenExact('every|all|each|todos|todas|cada')],
  ['lower bound', tokenExact('at least|al menos|como mínimo')],
  ['upper bound', tokenExact('at most|no more than|como máximo|no más de')],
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
    weekdays: matches(normalized(plain), weekdayPattern).map(day=>weekdayAliases.get(day)),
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

// Limited lexical relationship checks for English and Spanish. They are
// intentionally not a parser, translation engine, or claim fact-checker.
// Compare local claims only when shared, distinctive words anchor them
// unambiguously in both texts.
const directionPairs = [
  ['increase/decrease', tokenExact('increase|increases|increased|increasing|rise|rises|rose|risen|rising|aumenta|aumentan|aumentó|aumentaron|aumentar|sube|subió|subieron'),
    tokenExact('decrease|decreases|decreased|decreasing|reduce|reduces|reduced|reducing|fall|falls|fell|fallen|falling|disminuye|disminuyen|disminuyó|disminuyeron|disminuir|reduce|redujo|redujeron|baja|bajó|bajaron')],
  ['approve/reject', tokenExact('approve|approves|approved|approving|accept|accepts|accepted|aprobó|aprobaron|aprueba|acepta|aceptó|aceptaron'),
    tokenExact('reject|rejects|rejected|rejecting|deny|denies|denied|rechaza|rechazó|rechazaron|denegó|denegaron')],
  ['improve/worsen', tokenExact('improve|improves|improved|improving|mejora|mejoró|mejoraron'),
    tokenExact('worsen|worsens|worsened|worsening|empeora|empeoró|empeoraron')],
  ['above/below threshold', tokenExact('greater than|more than|higher than|above|at least|mayor que|más de|más que|al menos|por encima de'),
    tokenExact('less than|lower than|fewer than|below|at most|menor que|menos de|menos que|como máximo|por debajo de')],
  // Finite contrast sets. In particular, before and after stay on the same
  // side so equivalent reversed constructions ("A before B"/"B after A")
  // remain possible; the relation-key check already detects actual reversals.
  ['timing phase (before/after versus during)', tokenExact('before|after|prior to|following|antes(?: de| del)?|después(?: de| del)?|posterior a|previo a|previa a'),
    tokenExact('during|throughout|durante|a lo largo de')],
  ['solubility', tokenExact('soluble|solubles|dissolvable|disuelve|disuelven|dissolves?|dissolved'),
    tokenExact('insoluble|insolubles|undissolvable')],
  // The same words mean something different in law, finance and medicine.
  // Require explicit battery context in both passages before comparing charge.
  ['battery charge', tokenExact('charged|recharged|cargad[oa]s?|recargad[oa]s?'),
    tokenExact('depleted|discharged|drained|flat|agotad[oa]s?|descargad[oa]s?'), tokenExact('battery|batteries|baterías?|baterias?')],
  ['strength of evidence', tokenExact('suggest|suggests|suggested|suggesting|sugiere|sugieren|sugirió|sugirieron|sugerir'),
    tokenExact('prove|proves|proved|proving|proven|demonstrate|demonstrates|demonstrated|demuestra|demuestran|demostró|demostraron|demostrar')],
  ['association/causation', tokenExact('associations?|correlations?|correlated|correlates?|asociación|asociaciones|correlación|correlaciones|correlacionad[oa]s?'),
    tokenExact('causation|causality|causal|causes?|caused|causality|causalidad|caus[ao]|causan|causó|causaron|causad[oa]s?')],
]
const directionalSignals = (text, positive, negative) => [matches(text, positive).length, matches(text, negative).length]
function oppositeDirection(before, after, positive, negative, context=null) {
  if (context && (!matches(before,context).length || !matches(after,context).length)) return false
  const [a,b] = directionalSignals(before, positive, negative)
  const [c,d] = directionalSignals(after, positive, negative)
  return (a > c && b < d) || (a < c && b > d)
}

const claimBreak = /(?:[;\r\n]+|[.!?。！？](?=\s|$)|,\s+|\s+(?:and|but|while|whereas|although|y|pero|mientras(?: que)?|aunque)\s+)/iu
const labelPattern = /(?<![\p{L}\p{N}_])(?:group|grupo|cohort|cohorte|team|equipo|arm|trial|class|clase|site|sitio|batch|lote|category|categoría)\s+(?:[a-z]|[0-9]{1,5})(?![\p{L}\p{N}_])/giu
const anchorStop = new Set(('the this that these those with from into was were are has had have did does not never without will would could may might should must also only then than their there they them and but while for uno una unos unas los las del por para con sin que fue eran han hay sus este esta esto estos estas ese esa esos esas muy también nunca ningún ninguna puede debe podría debería más menos').split(' '))
function splitClaims(text) {
  // Don't split inside protected literals such as "(Jones, 2021)" or quoted
  // clauses. Otherwise an attribution could detach from its claim before
  // the local comparison even begins.
  const spans=[linkPattern,citationPattern,quotePattern].flatMap(pattern=>[...text.matchAll(pattern)].map(match=>({start:match.index,end:match.index+match[0].length}))).sort((a,b)=>a.start-b.start)
  const merged=[]
  for (const span of spans) {
    const previous=merged.at(-1)
    if (previous&&span.start<=previous.end) previous.end=Math.max(span.end,previous.end)
    else merged.push(span)
  }
  const clauses=[]
  let offset=0, current=0
  for (const match of text.matchAll(new RegExp(claimBreak.source,'giu'))) {
    const end=match.index+match[0].length
    while (merged[current]&&merged[current].end<=match.index) current++
    if (merged[current]&&merged[current].start<end) continue
    const clause=text.slice(offset,match.index)
    if (clause.trim()) clauses.push(clause)
    offset=end
  }
  if (text.slice(offset).trim()) clauses.push(text.slice(offset))
  return clauses
}
function anchorWords(clause, ignoredWords = null) {
  // Explicit labels preserve the difference between "Group A" and "Group B",
  // which otherwise both tokenize to the same substantive word.
  const plain = normalized(clause.replace(linkPattern, ' ').replace(citationPattern, ' ').replace(quotePattern,' '))
  const labels = matches(plain, labelPattern).map(value => 'label:' + value.replace(/\s+/gu, ' '))
  const tokens = plain.match(/[\p{L}\p{M}]+/gu) ?? []
  return new Set([...labels,...tokens.filter(token => token.length >= 3 && !anchorStop.has(token) && !ignoredWords?.has(token) &&
    !matches(token,weekdayPattern).length &&
    !directionPairs.some(([,a,b]) => matches(token,a).length || matches(token,b).length) &&
    !matches(token,numberWordPattern).length)])
}
function uniqueOwners(rows) {
  const owners = new Map()
  for (const [index,row] of rows.entries()) for (const word of row.anchors) {
    owners.set(word, owners.has(word) ? -1 : index)
  }
  return owners
}
function localClaimPairs(original, revision, {ignoredWords=null,requireComplete=false} = {}) {
  const a=splitClaims(original), b=splitClaims(revision)
  if (a.length > 256 || b.length > 256) return null
  const records = rows => rows.map(clause => ({clause,anchors:anchorWords(clause,ignoredWords)}))
  const left = records(a), right = records(b)
  const l = uniqueOwners(left), r = uniqueOwners(right)
  const links = (rows, own, other) => rows.map((row,i) => new Set([...row.anchors].filter(word => own.get(word)===i && (other.get(word)??-1)>=0).map(word => other.get(word))))
  const forward = links(left,l,r), backward = links(right,r,l)
  const pairs = forward.flatMap((targets,i) => {
    if (targets.size !== 1) return []
    const j = [...targets][0]
    return backward[j].size === 1 && backward[j].has(i) ? [[left[i].clause,right[j].clause]] : []
  })
  return requireComplete && (pairs.length < 2 || pairs.length !== a.length || pairs.length !== b.length) ? [] : pairs
}
function sameTally(left,right) {
  const a=tally(left), b=tally(right)
  return !missing(a,b).length && !missing(b,a).length
}

// Canonicalize simple explicit causal and chronological statements; only
// report reversals when both sides survive verbatim (apart from casing,
// spacing, punctuation, and common passive auxiliaries).
const relationPatterns = [
  ['causal',true,tokenExact('caused by|result(?:s|ed)? from|due to|attribut(?:ed|able) to|causado por|causada por|causados por|causadas por|debido a|debida a')],
  ['causal',false,tokenExact('caus(?:e|es|ed)|lead(?:s)? to|led to|result(?:s|ed)? in|causa|causan|causó|causaron|provoca|provocó|provocaron|produce|produjo')],
  ['chronological',true,tokenExact('after|follow(?:s|ed)?|después de|después|sigue a|siguió a')],
  ['chronological',false,tokenExact('before|precede(?:s|d)?|antes de|antes|precede|precedió')],
]
function relationKeys(text) {
  const result = []
  const side = span => normalized(span).replace(/\b(?:is|was|are|were|been|be|fue|era|fueron|es|son|han sido)\s*$/gu,'').replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim()
  for (const clause of splitClaims(text)) {
    const found = relationPatterns.flatMap(([kind,reverse,pattern]) => [...clause.matchAll(pattern)].map(match=>({kind,reverse,match})))
    // The active word may be contained in a longer passive marker ("caused
    // by"); prefer the longer span. Multiple independent markers are ambiguous.
    found.sort((a,b)=>a.match.index-b.match.index||b.match[0].length-a.match[0].length)
    const first=found[0]
    if (!first||found.some(entry=>entry.match.index<first.match.index||entry.match.index+entry.match[0].length>first.match.index+first.match[0].length)) continue
    const {kind,reverse,match}=first
    let from=side(clause.slice(0,match.index)), to=side(clause.slice(match.index+match[0].length))
    if (kind==='chronological') {
      // Recognize simple elliptical statements such as "A arrived before B"
      // ("before B arrived"). Keep the action in the relation key to avoid
      // confusing different events merely because actors are the same.
      const action=/\b(?:occurred|happened|took place|worked|started|began|ended|finished|arrived|left|ocurrió|sucedió|trabajó|empezó|comenzó|terminó|llegó|salió)$/u
      const a=from.match(action), b=to.match(action)
      if ((a&&!b)||(!a&&b)||(a&&b&&a[0]===b[0])) {
        from=a?from.slice(0,a.index).trim():from
        to=b?to.slice(0,b.index).trim():to
        if (reverse) [from,to]=[to,from]
        if (from&&to&&from!==to) result.push({kind,action:(a??b)[0],from,to})
        continue
      }
    }
    if (reverse) [from,to]=[to,from]
    if (from && to && from!==to) result.push({kind,from,to})
  }
  return result
}
function localRelationshipWarnings(original,revision) {
  const warnings = new Set()
  // Opposite markers are only a reason to check, not a determination of
  // altered meaning; a legitimate active/passive rewrite can require review.
  for (const [category,positive,negative,context] of directionPairs) {
    if (oppositeDirection(original,revision,positive,negative,context)) warnings.add('Opposite direction wording may have changed a claim: '+category+'.')
  }
  const pairs = localClaimPairs(original,revision)
  if (pairs===null) warnings.add('Local claim comparison exceeded its size limit. Compare shorter excerpts.')
  for (const [before,after] of pairs??[]) {
    const a=details(before), b=details(after), x=semanticMarkers(before), y=semanticMarkers(after)
    if (!sameTally(a.numbers,b.numbers)||!sameTally(x.quantities,y.quantities)||!sameTally(x.numberWords,y.numberWords)) warnings.add('Numbers or quantities may be attached to a different claim.')
    if (!sameTally(x.weekdays,y.weekdays)) warnings.add('A weekday may be attached to a different claim.')
    if (!sameTally(a.citations,b.citations)||!sameTally(a.quotes,b.quotes)) warnings.add('Citations or quoted text may be attached to a different claim.')
    if (!sameTally(x.negations,y.negations)) warnings.add('Negation may be attached to a different claim.')
    if (!sameTally(x.modalities,y.modalities)) warnings.add('Uncertainty or obligation may be attached to a different claim.')
    for (const [category,positive,negative,context] of directionPairs) if (oppositeDirection(before,after,positive,negative,context)) warnings.add('Opposite direction wording may have changed a claim: '+category+'.')
  }
  // Catch moved negation/modality even inside a single clause when both
  // target words survive in the opposite text. Synonym replacements alone
  // are not flagged as a scope shift by this lexical test.
  const plainWords=text=>new Set(normalized(text).match(/[\p{L}\p{M}]+/gu)??[])
  const scopeTargets=(text,pattern)=>[...text.matchAll(pattern)].map(match=>{
    // Do not cross punctuation/another clause looking for a target.
    const start=match.index+match[0].length
    const tail=text.slice(start,start+128).split(claimBreak,1)[0]
    return (normalized(tail).match(/[\p{L}\p{M}]+/gu)??[]).find(word=>word.length>=3&&!anchorStop.has(word))
  }).filter(Boolean)
  const leftWords=plainWords(original),rightWords=plainWords(revision)
  const movedScope=pattern=>{
    const a=scopeTargets(original,pattern),b=scopeTargets(revision,pattern)
    const deleted=missing(tally(a),tally(b)),added=missing(tally(b),tally(a))
    return deleted.some(word=>rightWords.has(word))&&added.some(word=>leftWords.has(word))
  }
  if (movedScope(negationPattern)) warnings.add('A negation marker may have moved to a different expression.')
  for (const [kind,pattern] of modality) if (movedScope(pattern)) warnings.add('A '+kind+' marker may have moved to a different expression.')
  const oldRelations=relationKeys(original), newRelations=relationKeys(revision)
  const key=({kind,action,from,to})=>JSON.stringify([kind,action??'',from,to])
  const oldKeys=tally(oldRelations.map(key)), newKeys=tally(newRelations.map(key))
  for (const relation of oldRelations) {
    const forward=key(relation), reverse=key({...relation,from:relation.to,to:relation.from})
    if ((oldKeys.get(forward)??0)>(newKeys.get(forward)??0) && (newKeys.get(reverse)??0)>(oldKeys.get(reverse)??0)) warnings.add('An explicit '+relation.kind+' relationship may have been reversed.')
  }
  return [...warnings]
}

export function checkFidelity(original, revision, preserveTerms = '') {
  if (original === revision) return []
  const before = details(original)
  const after = details(revision)
  const warnings = []
  const terms = preserveTermList(preserveTerms)
  if (terms.length > MAX_FIDELITY_TERMS) warnings.push('Too many protected terms to compare at once. Compare shorter excerpts with fewer protected terms.')
  const changedTerms = keywordChanges(original, revision, terms.slice(0,MAX_FIDELITY_TERMS))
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
    ['weekdays', 'Weekdays'],
    ['negations', 'Negation markers'], ['modalities', 'Modality markers'],
  ]) {
    const start = tally(originalSignals[key]), end = tally(revisedSignals[key])
    const changed = [...missing(start, end), ...missing(end, start)]
    if (changed.length) warnings.push(report(`${label} changed`, [...new Set(changed)]))
  }
  const names = [...new Set([...nameCandidates(original), ...nameCandidates(revision)])]
  if (names.length > MAX_FIDELITY_TERMS) warnings.push('Too many possible names or acronyms to compare at once. Check shorter excerpts to review these details.')
  const nameChanges = keywordChanges(original, revision, names.slice(0,MAX_FIDELITY_TERMS))
  if (nameChanges.length) warnings.push(report('Possible names or acronyms changed', nameChanges.map(change => change.term)))
  // Compare the attachment of names to claims independently of the names
  // themselves. Matching on a swapped name would point to the wrong claim.
  // Only consider complete reciprocal matches from other distinctive words;
  // ambiguous splitting/merging or paraphrases need human review.
  if (!nameChanges.length && names.length && names.length <= MAX_FIDELITY_TERMS) {
    const ignoredWords = new Set(names.flatMap(name => normalized(name).match(/[\p{L}\p{M}]+/gu)??[]))
    const matches = localClaimPairs(original, revision, {ignoredWords,requireComplete:true})
    if (matches?.some(([a,b]) => keywordChanges(a,b,names).length)) warnings.push('Names or acronyms may be attached to a different claim.')
  }
  warnings.push(...localRelationshipWarnings(original,revision))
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
