// Textarea selection indices are UTF-16 offsets. Native textareas normalize
// CRLF/CR to LF, so map that projection back to the exact stored source.
export function exactSelection(source, editorValue, start, end) {
  if (typeof source !== 'string' || typeof editorValue !== 'string' || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > editorValue.length || start >= end) return null
  let a = start, b = end
  if (source !== editorValue) {
    if (source.replace(/\r\n?/g,'\n') !== editorValue) return null
    const boundary = [0]
    for (let i=0;i<source.length;) {
      i += source[i] === '\r' && source[i+1] === '\n' ? 2 : 1
      boundary.push(i)
    }
    a = boundary[start]; b = boundary[end]
  }
  const splitsSurrogate = i => i>0 && i<source.length && /[\uD800-\uDBFF]/.test(source[i-1]) && /[\uDC00-\uDFFF]/.test(source[i])
  if (splitsSurrogate(a)||splitsSurrogate(b)||!source.slice(a,b).trim()) return null
  return { start:a, end:b }
}
export function applyPassage(source, range, revision, maxLength=32000) {
  const {start,end}=range??{}
  if(typeof source!=='string'||typeof revision!=='string'||!Number.isInteger(start)||!Number.isInteger(end)||start<0||start>=end||end>source.length||!revision.trim()) throw Error('The selected passage or returned revision is invalid.')
  if(source.length-end+start+revision.length>maxLength)throw Error('The revised draft would exceed the 32,000-character limit.')
  const text=source.slice(0,start)+revision+source.slice(end)
  return {text,scope:{start,end,revisionEnd:start+revision.length}}
}
export function preflightPassage(source, options, profile, limits) {
  if (!source.trim()) return 'Add original text or select a nonempty passage.'
  if (options.amount === 0) return ''
  if (source.length>limits.source) return 'Select a shorter passage: on-device AI accepts at most '+limits.source.toLocaleString('en-US')+' characters.'
  const lines=source.split(/\r\n|[\r\n]/u).filter(line=>line.trim())
  if(lines.length>limits.lines) return 'Select at most '+limits.lines+' nonempty lines or paragraphs.'
  if(lines.some(line=>/^(?:#{1,6}\s|[-+*]\s|\d+[.)]\s|>|\x60\x60\x60|~~~|\|)/u.test(line.trim())||/\x60|\[[^\]]+\]\(/u.test(line))) return 'Select plain prose without Markdown formatting, tables or code.'
  if (options.purpose.length>limits.purpose) return 'Shorten instructions to '+limits.purpose+' characters.'
  if (options.preserveTerms.length>limits.preserveTerms) return 'Shorten preserved keywords to '+limits.preserveTerms+' characters.'
  if (options.tone==='sample' && (!profile?.text.trim()||profile.text.length>limits.sample)) return 'Select a writing sample up to '+limits.sample.toLocaleString('en-US')+' characters, or choose a different tone.'
  return ''
}
