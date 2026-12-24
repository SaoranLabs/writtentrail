import { reviewChangeGroups } from './review.mjs'

export const MAX_TEXT = 32_000
const MAX_DRAFTS = 12
const MAX_HISTORY = 8
const MAX_PROFILES = 8
const THEMES = ['system','light','dark']
const SIZES = ['normal','large','compact']
const modeTargets = { polish: 15, rephrase: 40, deep: 70 }
export const MODES = modeTargets
export const uid = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)
const str = (x, max) => typeof x === 'string' && x.length <= max ? x : ''
const isText = x => typeof x === 'string' && x.length <= MAX_TEXT
const when = x => Number.isFinite(x) && x >= 0 ? x : Date.now()
const validId = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(x)
const maxDecisionCount = 32000
const cleanOptions = value => {
  const v = value && typeof value === 'object' ? value : {}
  const mode = Object.hasOwn(modeTargets,v.mode) ? v.mode : 'rephrase'
  return { mode, custom: v.custom === true, amount: Number.isInteger(v.amount) && v.amount>=0 && v.amount<=100 ? v.amount: modeTargets[mode],
    tone: ['clear','formal','casual','sample'].includes(v.tone) ? v.tone : 'clear',
    profileId: validId(v.profileId) ? v.profileId : '', purpose: str(v.purpose,600),
    preserveTerms: str(v.preserveTerms,4000), language: v.language==='es'?'es':'en' }
}
export function newDraft(title='Untitled draft', original='') {
  return {id:uid(),title,original,proposal:null,basis:null,proposalKind:null,review:null,decisions:{},history:[],options:cleanOptions({}),updatedAt:Date.now()}
}
function snapshot(draft,label) {
  return {id:uid(),label:label.slice(0,120),at:Date.now(),original:draft.original,proposal:draft.proposal,basis:draft.basis,
    proposalKind:draft.proposalKind,review:draft.review,decisions:{...draft.decisions}}
}
export function checkpoint(draft,label='Saved version') {
  const item=snapshot(draft,label)
  return {...draft,history:[item,...draft.history].slice(0,MAX_HISTORY),updatedAt:Date.now()}
}
export function restoreVersion(draft,id) {
  const item=draft.history.find(x=>x.id===id)
  if(!item) return draft
  const saved=checkpoint(draft,'Before restore')
  return {...saved,original:item.original,proposal:item.proposal,basis:item.basis,proposalKind:item.proposalKind,
    review:item.review,decisions:{...item.decisions},updatedAt:Date.now()}
}
export function withProposal(draft,value,kind='manual',review=null) {
  if(!isText(value)) throw Error('Suggested text is too long.')
  const saved=checkpoint(draft,'Before new revision')
  return {...saved,proposal:value,basis:draft.original,proposalKind:kind,review:cleanReview(review),decisions:{},updatedAt:Date.now()}
}
export function comparison(draft) {
  if(draft.proposal===null || draft.basis===null) return {groups:[],count:0,pending:0,accepted:0,rejected:0,final:draft.original,stale:false}
  const basis=draft.basis,proposal=draft.proposal
  let groups=reviewChangeGroups(basis,proposal,undefined,draft.proposalKind==='ai')
  if(groups.map(g=>g.before).join('')!==basis || groups.map(g=>g.after).join('')!==proposal) {
    groups=[{before:basis,after:proposal,edited:basis!==proposal}]
  }
  const marked=groups.map((g,index)=>({...g,index,decision:!g.edited?'unchanged':(['accepted','rejected'].includes(draft.decisions[index])?draft.decisions[index]:'pending')}))
  return {groups:marked,count:marked.filter(g=>g.edited).length,pending:marked.filter(g=>g.decision==='pending').length,
    accepted:marked.filter(g=>g.decision==='accepted').length,rejected:marked.filter(g=>g.decision==='rejected').length,
    final:marked.map(g=>g.decision==='accepted'?g.after:g.before).join(''),stale:draft.original!==basis}
}
export const allReviewed = draft => {const r=comparison(draft);return draft.proposal!==null && !r.stale && r.pending===0}
export function decide(draft,index,decision) {
  const r=comparison(draft)
  if(r.stale || !r.groups.some(g=>g.edited && g.index===index)||!['accepted','rejected','pending'].includes(decision))return draft
  const decisions={...draft.decisions}
  if(decision==='pending')delete decisions[index];else decisions[index]=decision
  return {...draft,decisions,updatedAt:Date.now()}
}
export function decideAll(draft,decision) {
  const r=comparison(draft)
  if(r.stale || !['accepted','rejected','pending'].includes(decision))return draft
  return {...draft,decisions:decision==='pending'?{}:Object.fromEntries(r.groups.filter(g=>g.edited).map(g=>[g.index,decision])),updatedAt:Date.now()}
}
function cleanReview(x) {
  if(!x || typeof x!=='object')return null
  // Only status metadata is retained, never untrusted HTML.
  const warnings=Array.isArray(x.warnings)?x.warnings.filter(w=>typeof w==='string').slice(0,20).map(w=>w.slice(0,500)):[]
  const a=x.rewriteAmount
  return {warnings, rewriteAmount:a&&Number.isFinite(a.target)&&Number.isFinite(a.actual)?
    {target:a.target,actual:a.actual,tolerance:Number.isFinite(a.tolerance)?a.tolerance:null,status:str(a.status,40)}:null,
    semantic:x.semantic&&typeof x.semantic==='object'?{status:str(x.semantic.status,40),note:str(x.semantic.note,500)}:null}
}
function cleanDecisions(x) {
  if(!x||typeof x!=='object')return {}
  return Object.fromEntries(Object.entries(x).slice(0,maxDecisionCount).filter(([k,v])=>/^\d{1,5}$/.test(k)&&['accepted','rejected'].includes(v)))
}
function cleanRevision(x) {
  if(!x||!isText(x.original))return null
  const proposal=isText(x.proposal)&&isText(x.basis)?x.proposal:null
  return {original:x.original,proposal,basis:proposal===null?null:x.basis,proposalKind:proposal===null?null:(x.proposalKind==='ai'?'ai':'manual'),
    review:cleanReview(x.review),decisions:proposal===null?{}:cleanDecisions(x.decisions)}
}
function cleanDraft(x) {
  const main=cleanRevision(x)
  if(!main || !validId(x.id))return null
  return {...main,id:x.id,title:str(x.title,120)||'Untitled draft',options:cleanOptions(x.options),updatedAt:when(x.updatedAt),
    history:Array.isArray(x.history)?x.history.slice(0,MAX_HISTORY).flatMap(item=>{
      const v=cleanRevision(item)
      return v&&validId(item.id)?[{...v,id:item.id,label:str(item.label,120)||'Saved version',at:when(item.at)}]:[]
    }):[]}
}
export function defaultWorkspace() {
  const draft=newDraft()
  return {schema:1,activeId:draft.id,drafts:[draft],profiles:[],settings:{theme:'light',readingSize:'normal'}}
}
export function validateWorkspace(x) {
  if(!x || x.schema!==1||!Array.isArray(x.drafts)||!x.drafts.length||x.drafts.length>MAX_DRAFTS)throw Error('This is not a valid WrittenTrail workspace backup.')
  const drafts=x.drafts.map(cleanDraft)
  if(drafts.some(d=>!d)||new Set(drafts.map(d=>d.id)).size!==drafts.length)throw Error('A saved draft is damaged or too large. Nothing was replaced.')
  const profiles=Array.isArray(x.profiles)?x.profiles.slice(0,MAX_PROFILES).flatMap(p=>validId(p.id)&&typeof p.text==='string'&&p.text.length<=24000&&str(p.name,100)?
    [{id:p.id,name:p.name,text:p.text}]:[]):[]
  return {schema:1,activeId:drafts.some(d=>d.id===x.activeId)?x.activeId:drafts[0].id,drafts,profiles,
    settings:{theme:THEMES.includes(x.settings?.theme)?x.settings.theme:'light',readingSize:SIZES.includes(x.settings?.readingSize)?x.settings.readingSize:'normal'}}
}
// The local storage recovery reader above remains backward-compatible and
// tolerant. External backups, by contrast, are untrusted. Validate their raw
// contents BEFORE the recovery reader can normalize or discard any data.
const record = x => x!==null && typeof x==='object' && !Array.isArray(x)
function assertImported(condition,reason) {
  if(!condition)throw Error(reason+' Nothing was imported.')
}
const boundedString = (x,max) => typeof x==='string' && x.length<=max
const validDate = x => Number.isFinite(x) && x>=0 && x<=8.64e15
function validateOptional(record,field,test,reason) {
  if(Object.hasOwn(record,field))assertImported(test(record[field]),reason)
}
function validateExternalRevision(x) {
  const damaged='A saved draft or version has damaged or oversized writing'
  assertImported(record(x)&&isText(x.original),damaged)
  const hasProposal=x.proposal!==null&&x.proposal!==undefined
  const hasBasis=x.basis!==null&&x.basis!==undefined
  assertImported(hasProposal===hasBasis&&(!hasProposal||(isText(x.proposal)&&isText(x.basis))),damaged)
  if(hasProposal)validateOptional(x,'proposalKind',kind=>kind==='ai'||kind==='manual','A saved proposal has an invalid type')
  else validateOptional(x,'proposalKind',kind=>kind===null,'A saved draft has an invalid proposal type')
  if(Object.hasOwn(x,'decisions')) {
    const entries=record(x.decisions)?Object.entries(x.decisions):null
    assertImported(entries!==null&&entries.length<=maxDecisionCount&&
      (hasProposal||!entries.length)&&entries.every(([k,v])=>/^(?:0|[1-9]\d{0,4})$/.test(k)&&['accepted','rejected'].includes(v)),
      'A saved revision has damaged review decisions')
  }
  // Imported AI receipts are never trusted, even when their metadata looks
  // valid. The original, proposal, and exact comparison basis are retained.
}
function validateExternalOptions(options) {
  assertImported(record(options),'A saved draft has damaged settings')
  const invalid='A saved draft has damaged or oversized settings'
  validateOptional(options,'mode',value=>typeof value==='string'&&Object.hasOwn(modeTargets,value),invalid)
  validateOptional(options,'custom',value=>typeof value==='boolean',invalid)
  validateOptional(options,'amount',value=>Number.isInteger(value)&&value>=0&&value<=100,invalid)
  validateOptional(options,'tone',value=>['clear','formal','casual','sample'].includes(value),invalid)
  validateOptional(options,'profileId',value=>value===''||validId(value),invalid)
  validateOptional(options,'purpose',value=>boundedString(value,600),invalid)
  validateOptional(options,'preserveTerms',value=>boundedString(value,4000),invalid)
  validateOptional(options,'language',value=>value==='en'||value==='es',invalid)
}
function unverifyImportedRevision(revision) {
  const wasAI=revision.proposalKind==='ai'
  return {...revision,proposalKind:revision.proposal===null?null:'manual',review:null,
    // AI comparisons use different edit grouping from manual comparisons.
    // Even when indexes would happen to align, the imported receipt and review
    // are not proof that any edits were assessed. Require fresh decisions.
    decisions:wasAI?{}:revision.decisions}
}
export function validateImportedWorkspace(x) {
  assertImported(record(x)&&x.schema===1&&Array.isArray(x.drafts)&&x.drafts.length>0&&x.drafts.length<=MAX_DRAFTS,
    'This is not a valid WrittenTrail workspace backup')
  const draftIds=new Set()
  for(const draft of x.drafts) {
    validateExternalRevision(draft)
    assertImported(validId(draft.id)&&!draftIds.has(draft.id),'A saved draft has a missing or duplicate ID')
    draftIds.add(draft.id)
    validateOptional(draft,'title',value=>boundedString(value,120),'A saved draft has a damaged or oversized title')
    validateOptional(draft,'updatedAt',validDate,'A saved draft has a damaged date')
    validateOptional(draft,'options',value=>record(value),'A saved draft has damaged settings')
    if(Object.hasOwn(draft,'options'))validateExternalOptions(draft.options)
    const versionIds=new Set()
    validateOptional(draft,'history',value=>Array.isArray(value)&&value.length<=MAX_HISTORY,'A saved draft has damaged or too many versions')
    for(const version of draft.history??[]) {
      validateExternalRevision(version)
      assertImported(validId(version.id)&&!versionIds.has(version.id),'A saved version has a missing or duplicate ID')
      versionIds.add(version.id)
      validateOptional(version,'label',value=>boundedString(value,120),'A saved version has a damaged or oversized label')
      validateOptional(version,'at',validDate,'A saved version has a damaged date')
    }
  }
  validateOptional(x,'activeId',value=>draftIds.has(value),'The active draft is missing from the backup')
  validateOptional(x,'profiles',value=>Array.isArray(value)&&value.length<=MAX_PROFILES,'The backup has damaged or too many writing profiles')
  const profileIds=new Set()
  for(const profile of x.profiles??[]) {
    assertImported(record(profile)&&validId(profile.id)&&!profileIds.has(profile.id)&&
      boundedString(profile.name,100)&&Boolean(profile.name)&&boundedString(profile.text,24000),'A writing profile is damaged, oversized, or has a duplicate ID')
    profileIds.add(profile.id)
  }
  validateOptional(x,'settings',record,'The backup has damaged settings')
  if(x.settings) {
    validateOptional(x.settings,'theme',value=>THEMES.includes(value),'The backup has an invalid theme')
    validateOptional(x.settings,'readingSize',value=>SIZES.includes(value),'The backup has an invalid reading size')
  }
  const valid=validateWorkspace(x)
  return {...valid,drafts:valid.drafts.map(d=>({...unverifyImportedRevision(d),history:d.history.map(unverifyImportedRevision)}))}
}
function keepCompatibleManualDecisions(revision) {
  const indexes=Object.keys(revision.decisions)
  if(indexes.length) {
    const edited=new Set(comparison(revision).groups.filter(g=>g.edited).map(g=>String(g.index)))
    // An external backup may have used another browser's text segmenter.
    // If an index no longer refers to an actual edit, re-review rather than
    // silently applying decisions to a mismatched set of groups.
    if(indexes.some(index=>!edited.has(index)))return {...revision,decisions:{}}
  }
  return revision
}
export function addDraft(workspace,title,original='') {
  if(workspace.drafts.length>=MAX_DRAFTS)throw Error('This browser workspace supports up to 12 drafts. Export a backup before removing one.')
  if(!isText(original))throw Error('Text is too long.')
  const d=newDraft(title||'Untitled draft',original)
  return {...workspace,activeId:d.id,drafts:[d,...workspace.drafts]}
}
export function removeDraft(workspace,id) {
  if(!workspace.drafts.some(d=>d.id===id))return workspace
  const drafts=workspace.drafts.filter(d=>d.id!==id)
  if(!drafts.length){const d=newDraft();return {...workspace,drafts:[d],activeId:d.id}}
  return {...workspace,drafts,activeId:workspace.activeId===id?drafts[0].id:workspace.activeId}
}
export function updateDraft(workspace,draft) {
  return {...workspace,drafts:workspace.drafts.map(d=>d.id===draft.id?draft:d)}
}
export function mergeBackup(workspace,incoming) {
  const valid=validateImportedWorkspace(incoming)
  if(workspace.drafts.length+valid.drafts.length>MAX_DRAFTS)throw Error('Not enough room to import all drafts. Export your existing workspace first and remove drafts if needed.')
  const ids=new Map(valid.profiles.map(p=>[p.id,uid()]))
  if(workspace.profiles.length+valid.profiles.length>MAX_PROFILES)throw Error('Not enough room for all writing profiles. Nothing was changed.')
  const imported=valid.drafts.map(d=>({...keepCompatibleManualDecisions(d),id:uid(),title:(d.title+' (imported)').slice(0,120),
    history:d.history.map(keepCompatibleManualDecisions),options:{...d.options,profileId:ids.get(d.options.profileId)||''}}))
  return {...workspace,drafts:[...imported,...workspace.drafts],activeId:imported[0].id,
    profiles:[...workspace.profiles,...valid.profiles.map(p=>({...p,id:ids.get(p.id)}))]}
}
export function parseEnvelope(value) {
  if(!value)return null
  const data=JSON.parse(value)
  if(!data || typeof data.stamp!=='string'||!Number.isInteger(data.version)||data.version<1)throw Error('Saved workspace metadata is damaged.')
  return {...data,workspace:validateWorkspace(data.workspace)}
}
export function workspaceKey(userId) {
  if(!validId(userId))throw Error('Invalid workspace identity.')
  return 'writtentrail.web.v1.'+userId
}
export function loadWorkspace(storage,key) {
  const envelope=parseEnvelope(storage.getItem(key))
  return envelope?{workspace:envelope.workspace,stamp:envelope.stamp,version:envelope.version,at:envelope.at}:{workspace:defaultWorkspace(),stamp:null,version:0,at:null}
}
// Each browser tab has its own recovery journal. A save only replaces the shared
// copy when the observed stamp matches; callers use Web Locks when available.
export function saveWorkspace(storage,key,tabId,workspace,expectedStamp,expectedVersion) {
  const now=Date.now()
  const envelope={stamp:uid(),version:expectedVersion+1,at:now,workspace}
  const serialized=JSON.stringify(envelope)
  const journal=key+'.recovery.'+tabId
  let current
  try{current=parseEnvelope(storage.getItem(key))}catch{storage.setItem(journal,serialized);return {ok:false,reason:'conflict',journal}}
  if((current?.stamp??null)!==expectedStamp) {
    storage.setItem(journal,serialized)
    return {ok:false,reason:'conflict',journal}
  }
  // Keep a recoverable copy until the shared write is verified. LocalStorage
  // is bounded; if its quota is hit the caller reports unsaved and offers export.
  storage.setItem(journal,serialized)
  storage.setItem(key,serialized)
  if(parseEnvelope(storage.getItem(key))?.stamp!==envelope.stamp)return {ok:false,reason:'conflict',journal}
  // Keep this tab's journal until a clean close/new load so concurrent writes
  // cannot silently erase recovery material.
  return {ok:true,stamp:envelope.stamp,version:envelope.version,at:now,journal}
}
export function recoveryKeys(storage,key) {
  const results=[]
  for(let i=0;i<storage.length;i++) {
    const k=storage.key(i)
    if(k?.startsWith(key+'.recovery.'))try{
      const entry=parseEnvelope(storage.getItem(k))
      if(entry)results.push({key:k,at:entry.at,stamp:entry.stamp,workspace:entry.workspace})
    }catch{}
  }
  return results.sort((a,b)=>b.at-a.at)
}
