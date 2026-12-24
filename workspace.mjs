import { reviewChangeGroups, REVIEW_PLAN_VERSION } from './review.mjs?v=20261224-6'

export const MAX_TEXT = 32_000
export const MAX_DRAFTS = 12
export const MAX_HISTORY = 8
export const MAX_PROFILES = 8
// A shared UTF-8 contract for downloads and uploads. Large workspaces can be
// exported one draft at a time instead of producing an unusable backup.
export const MAX_BACKUP_BYTES = 32 * 1024 * 1024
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
  return {id:uid(),title,original,proposal:null,basis:null,proposalKind:null,review:null,decisions:{},reviewPlanVersion:REVIEW_PLAN_VERSION,decisionFingerprint:null,reviewNeedsFreshReview:false,history:[],options:cleanOptions({}),updatedAt:Date.now()}
}
function snapshot(draft,label) {
  return {id:uid(),label:label.slice(0,120),at:Date.now(),original:draft.original,proposal:draft.proposal,basis:draft.basis,
    proposalKind:draft.proposalKind,review:draft.review,decisions:{...draft.decisions},reviewPlanVersion:draft.reviewPlanVersion,decisionFingerprint:draft.decisionFingerprint,reviewNeedsFreshReview:draft.reviewNeedsFreshReview===true}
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
    review:item.review,decisions:{...item.decisions},reviewPlanVersion:item.reviewPlanVersion,decisionFingerprint:item.decisionFingerprint,reviewNeedsFreshReview:item.reviewNeedsFreshReview===true,updatedAt:Date.now()}
}
export function withProposal(draft,value,kind='manual',review=null) {
  if(!isText(value)) throw Error('Suggested text is too long.')
  if(review?.scope&&!validReviewScope(review.scope,draft.original,value))throw Error('The selected excerpt does not match the returned revision. The original is unchanged.')
  const saved=checkpoint(draft,'Before new revision')
  return {...saved,proposal:value,basis:draft.original,proposalKind:kind,review:cleanReview(review,draft.original,value),decisions:{},reviewPlanVersion:REVIEW_PLAN_VERSION,decisionFingerprint:null,reviewNeedsFreshReview:false,updatedAt:Date.now()}
}
// The fingerprint includes the exact comparison texts and group boundaries.
// It is a compatibility check (not cryptographic evidence of authorship): it
// prevents an old or differently segmented index from reviewing another edit.
function groupFingerprint(groups) {
  let h=2166136261,other=0x9e3779b9
  const mix=value=>{h=Math.imul(h^value,16777619);other=Math.imul(other^value,2246822519)}
  for(const group of groups) {
    mix(group.before.length);mix(group.after.length);mix(group.edited?1:0)
    for(let i=0;i<group.before.length;i++)mix(group.before.charCodeAt(i))
    for(let i=0;i<group.after.length;i++)mix(group.after.charCodeAt(i))
  }
  return (h>>>0).toString(16).padStart(8,'0')+(other>>>0).toString(16).padStart(8,'0')
}
export function comparison(draft) {
  if(draft.proposal===null || draft.basis===null) return {groups:[],count:0,pending:0,accepted:0,rejected:0,final:draft.original,stale:false}
  const basis=draft.basis,proposal=draft.proposal
  let groups=reviewChangeGroups(basis,proposal,undefined,draft.proposalKind==='ai')
  if(groups.map(g=>g.before).join('')!==basis || groups.map(g=>g.after).join('')!==proposal) {
    groups=[{before:basis,after:proposal,edited:basis!==proposal}]
  }
  const fingerprint=groupFingerprint(groups)
  const compatible=draft.reviewPlanVersion===REVIEW_PLAN_VERSION&&draft.decisionFingerprint===fingerprint
  const decisions=compatible?draft.decisions:{}
  const marked=groups.map((g,index)=>({...g,index,decision:!g.edited?'unchanged':(['accepted','rejected'].includes(decisions[index])?decisions[index]:'pending')}))
  return {groups:marked,count:marked.filter(g=>g.edited).length,pending:marked.filter(g=>g.decision==='pending').length,
    accepted:marked.filter(g=>g.decision==='accepted').length,rejected:marked.filter(g=>g.decision==='rejected').length,fingerprint,
    needsFreshReview:draft.reviewNeedsFreshReview===true||(!compatible&&Object.keys(draft.decisions??{}).length>0),
    final:marked.map(g=>g.decision==='accepted'?g.after:g.before).join(''),stale:draft.original!==basis}
}
export const allReviewed = draft => {const r=comparison(draft);return draft.proposal!==null && !r.stale && r.pending===0}
export function decide(draft,index,decision) {
  const r=comparison(draft)
  if(r.stale || !r.groups.some(g=>g.edited && g.index===index)||!['accepted','rejected','pending'].includes(decision))return draft
  const decisions=draft.reviewPlanVersion===REVIEW_PLAN_VERSION&&draft.decisionFingerprint===r.fingerprint?{...draft.decisions}:{}
  if(decision==='pending')delete decisions[index];else decisions[index]=decision
  const pending=r.groups.some(g=>g.edited&&!['accepted','rejected'].includes(decisions[g.index]))
  return {...draft,decisions,reviewPlanVersion:REVIEW_PLAN_VERSION,decisionFingerprint:r.fingerprint,reviewNeedsFreshReview:r.needsFreshReview===true&&pending,updatedAt:Date.now()}
}
export function decideAll(draft,decision) {
  const r=comparison(draft)
  if(r.stale || !['accepted','rejected','pending'].includes(decision))return draft
  return {...draft,decisions:decision==='pending'?{}:Object.fromEntries(r.groups.filter(g=>g.edited).map(g=>[g.index,decision])),reviewPlanVersion:REVIEW_PLAN_VERSION,decisionFingerprint:r.fingerprint??null,reviewNeedsFreshReview:r.needsFreshReview===true&&decision==='pending',updatedAt:Date.now()}
}
function validReviewScope(scope,basis,proposal) {
  if(!scope||!isText(basis)||!isText(proposal))return false
  const {start,end,revisionEnd}=scope
  return [start,end,revisionEnd].every(Number.isInteger)&&start>=0&&end>=start&&revisionEnd>=start&&end<=basis.length&&revisionEnd<=proposal.length&&
    basis.slice(0,start)===proposal.slice(0,start)&&basis.slice(end)===proposal.slice(revisionEnd)
}
function cleanReview(x,basis,proposal) {
  if(!x || typeof x!=='object')return null
  if(x.scope!==undefined&&!validReviewScope(x.scope,basis,proposal))return null
  // Only status metadata is retained, never untrusted HTML.
  const warnings=Array.isArray(x.warnings)?x.warnings.filter(w=>typeof w==='string').slice(0,20).map(w=>w.slice(0,500)):[]
  const a=x.rewriteAmount
  return {warnings, rewriteAmount:a&&Number.isFinite(a.target)&&Number.isFinite(a.actual)?
    {target:a.target,actual:a.actual,tolerance:Number.isFinite(a.tolerance)?a.tolerance:null,status:str(a.status,40)}:null,
    semantic:x.semantic&&typeof x.semantic==='object'?{status:str(x.semantic.status,40),note:str(x.semantic.note,500)}:null,
    ...(x.scope?{scope:{start:x.scope.start,end:x.scope.end,revisionEnd:x.scope.revisionEnd}}:{})}
}
function cleanDecisions(x) {
  if(!x||typeof x!=='object')return {}
  return Object.fromEntries(Object.entries(x).slice(0,maxDecisionCount).filter(([k,v])=>/^\d{1,5}$/.test(k)&&['accepted','rejected'].includes(v)))
}
function cleanRevision(x) {
  if(!x||!isText(x.original))return null
  const proposal=isText(x.proposal)&&isText(x.basis)?x.proposal:null
  const currentPlan=x.reviewPlanVersion===REVIEW_PLAN_VERSION
  // Version 2 already stored exact group fingerprints. Preserve manual
  // decisions only if v3 recomputes the identical plan (checked below).
  // Older AI receipts/decisions need fresh review under changed safeguards.
  const compatibleManual=x.reviewPlanVersion===2&&x.proposalKind!=='ai'
  const decisionFingerprint=(currentPlan||compatibleManual)&&typeof x.decisionFingerprint==='string'&&/^[0-9a-f]{16}$/.test(x.decisionFingerprint)?x.decisionFingerprint:null
  const rawDecisions=cleanDecisions(x.decisions)
  const normalized={original:x.original,proposal,basis:proposal===null?null:x.basis,proposalKind:proposal===null?null:(x.proposalKind==='ai'?'ai':'manual'),
    review:proposal!==null&&currentPlan?cleanReview(x.review,x.basis,proposal):null,decisions:proposal===null||!decisionFingerprint?{}:rawDecisions,
    reviewPlanVersion:REVIEW_PLAN_VERSION,decisionFingerprint,
    reviewNeedsFreshReview:proposal!==null&&(x.reviewNeedsFreshReview===true||(!decisionFingerprint&&Object.keys(rawDecisions).length>0)||(!currentPlan&&Boolean(x.review)))}
  return keepCompatibleManualDecisions(normalized)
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
    decisions:wasAI?{}:revision.decisions,decisionFingerprint:wasAI?null:revision.decisionFingerprint,
    reviewNeedsFreshReview:revision.reviewNeedsFreshReview===true||(wasAI&&revision.proposal!==null)}
}
function assertWorkspaceShape(x) {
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
}
export function validateImportedWorkspace(x) {
  assertWorkspaceShape(x)
  const valid=validateWorkspace(x)
  return {...valid,drafts:valid.drafts.map(d=>({...keepCompatibleManualDecisions(unverifyImportedRevision(d)),history:d.history.map(v=>keepCompatibleManualDecisions(unverifyImportedRevision(v)))}))}
}
function keepCompatibleManualDecisions(revision) {
  const indexes=Object.keys(revision.decisions)
  if(indexes.length) {
    const compare=comparison(revision)
    const edited=new Set(compare.groups.filter(g=>g.edited).map(g=>String(g.index)))
    // An external backup may have used another browser's text segmenter.
    // If an index no longer refers to an actual edit, re-review rather than
    // silently applying decisions to a mismatched set of groups.
    if(compare.fingerprint!==revision.decisionFingerprint||indexes.some(index=>!edited.has(index)))return {...revision,decisions:{},decisionFingerprint:null,reviewNeedsFreshReview:true}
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
function isUnusedPlaceholder(workspace) {
  if(workspace.drafts.length!==1||workspace.profiles.length!==0)return false
  const d=workspace.drafts[0]
  return d.title==='Untitled draft'&&d.original===''&&d.proposal===null&&d.basis===null&&!d.review&&
    d.history.length===0&&Object.keys(d.decisions).length===0&&JSON.stringify(d.options)===JSON.stringify(cleanOptions({}))
}
// Restoration validates the entire backup before the caller replaces anything.
// Imported AI receipts and review plans are deliberately unverified, but the
// original draft titles, identifiers, settings, text and version history remain.
export const restoreBackup = incoming=>validateImportedWorkspace(incoming)
export function mergeBackup(workspace,incoming,{replaceEmpty=false}={}) {
  const valid=validateImportedWorkspace(incoming)
  if(isUnusedPlaceholder(workspace)&&(replaceEmpty||workspace.drafts.length+valid.drafts.length>MAX_DRAFTS))return valid
  if(workspace.drafts.length+valid.drafts.length>MAX_DRAFTS)throw Error('Not enough room to import all drafts. Export your existing workspace first and remove drafts if needed.')
  const ids=new Map(),profiles=[...workspace.profiles]
  for(const p of valid.profiles) {
    // Draft-by-draft backup files may share the same writing sample. Exact
    // matches need not consume additional profile slots.
    const existing=profiles.find(profile=>profile.name===p.name&&profile.text===p.text)
    const id=existing?.id??uid();ids.set(p.id,id)
    if(!existing)profiles.push({...p,id})
  }
  if(profiles.length>MAX_PROFILES)throw Error('Not enough room for all writing profiles. Nothing was changed.')
  const imported=valid.drafts.map(d=>({...d,id:uid(),title:(d.title+' (imported)').slice(0,120),
    options:{...d.options,profileId:ids.get(d.options.profileId)||''}}))
  return {...workspace,drafts:[...imported,...workspace.drafts],activeId:imported[0].id,
    profiles}
}
export function serializeWorkspaceBackup(workspace,{draftId,includeAllProfiles=true}={}) {
  let backup=workspace
  if(draftId!==undefined) {
    const draft=workspace.drafts.find(d=>d.id===draftId)
    if(!draft)throw Error('That draft is no longer available to export.')
    // Split private workspace backups must not lose unused writing samples.
    // A caller exporting only the selected draft can explicitly omit unrelated
    // profiles, while retaining the profile referenced by that draft.
    backup={...workspace,activeId:draft.id,drafts:[draft],profiles:workspace.profiles.filter(p=>includeAllProfiles||p.id===draft.options.profileId)}
  }
  // Use the very same raw shape validator as import, without converting valid
  // local review metadata into imported (unverified) metadata during export.
  assertWorkspaceShape(backup)
  const serialized=JSON.stringify(backup)
  if(new TextEncoder().encode(serialized).byteLength>MAX_BACKUP_BYTES)throw Error('This backup exceeds the 32 MiB import limit. Export individual draft backups instead.')
  return serialized
}
function parseStoredEnvelope(value,normalize) {
  if(value===null||value===undefined)return null
  const data=JSON.parse(value)
  if(!data || typeof data.stamp!=='string'||!Number.isInteger(data.version)||data.version<1)throw Error('Saved workspace metadata is damaged.')
  // A malformed local record must remain recoverable: do not silently discard
  // text-bearing versions or profiles and later overwrite the damaged record.
  // The raw shape validator is backward-compatible with omitted optional fields.
  assertWorkspaceShape(data.workspace)
  return normalize?{...data,workspace:validateWorkspace(data.workspace)}:data
}
export const parseEnvelope=value=>parseStoredEnvelope(value,true)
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
function makeEnvelope(workspace,expectedVersion) {
  // Reject malformed state before writing *either* copy. Never make a good
  // saved workspace unrecoverable by replacing it with invalid data.
  assertWorkspaceShape(workspace)
  const now=Date.now()
  return {stamp:uid(),version:expectedVersion+1,at:now,workspace}
}
const clearedResult = () => ({ok:false,reason:'storage-cleared',journal:null})
function removeExactJournal(storage,journal,serialized) {
  // Never remove a distinct journal written by a different operation.
  try{if(storage.getItem(journal)===serialized)storage.removeItem(journal)}catch{}
}
function writeRecovery(storage,key,journal,serialized,hadPrimary) {
  storage.setItem(journal,serialized)
  // A clear/delete in another tab can occur during the journal write, even
  // when no shared write is attempted. Do not recreate deleted private text.
  if(hadPrimary&&storage.getItem(key)===null){
    removeExactJournal(storage,journal,serialized)
    return clearedResult()
  }
  return {ok:true,journal}
}
export function saveRecoveryOnly(storage,key,tabId,workspace,expectedVersion,{expectedStamp=null,expectedPrimary=false}={}) {
  const currentRaw=storage.getItem(key),journal=key+'.recovery.'+tabId
  // A damaged primary may be known to exist without having a usable stamp.
  // Treat its disappearance as deletion, not a new empty workspace.
  if((expectedStamp!==null||expectedPrimary)&&currentRaw===null)return clearedResult()
  return writeRecovery(storage,key,journal,JSON.stringify(makeEnvelope(workspace,expectedVersion)),currentRaw!==null)
}
// Explicit recovery only: the caller must have obtained confirmation that an
// exact backup of the damaged raw record was downloaded. Never authorize an
// ordinary save, a cleared key, or a changed/valid primary via this pathway.
export function replaceDamagedPrimary(storage,key,tabId,workspace,expectedRaw) {
  const currentRaw=storage.getItem(key)
  if(currentRaw===null)return clearedResult()
  if(typeof expectedRaw!=='string'||currentRaw!==expectedRaw)return {ok:false,reason:'conflict',journal:null}
  try{parseStoredEnvelope(expectedRaw,false);return {ok:false,reason:'conflict',journal:null}}catch{}
  const envelope=makeEnvelope(workspace,0),serialized=JSON.stringify(envelope),journal=key+'.recovery.'+tabId
  const recorded=writeRecovery(storage,key,journal,serialized,true)
  if(!recorded.ok)return recorded
  const nowRaw=storage.getItem(key)
  if(nowRaw===null){removeExactJournal(storage,journal,serialized);return clearedResult()}
  if(nowRaw!==expectedRaw)return {ok:false,reason:'conflict',journal}
  storage.setItem(key,serialized)
  const committed=storage.getItem(key)
  if(committed===null){removeExactJournal(storage,journal,serialized);return clearedResult()}
  if(committed!==serialized)return {ok:false,reason:'conflict',journal}
  return {ok:true,stamp:envelope.stamp,version:envelope.version,at:envelope.at,journal}
}
// A clean tab may prune only its own exact redundant journal inside the
// shared Web Lock. Never delete other tabs' journals or unique work.
export function pruneOwnMatchingJournal(storage,key,tabId,{exclusive=false}={}) {
  if(!exclusive)return false
  const journal=key+'.recovery.'+tabId
  try{
    const raw=storage.getItem(key)
    if(raw===null||storage.getItem(journal)!==raw)return false
    parseStoredEnvelope(raw,false)
    if(storage.getItem(key)!==raw||storage.getItem(journal)!==raw)return false
    storage.removeItem(journal)
    const currentRaw=storage.getItem(key)
    if(currentRaw===raw)return storage.getItem(journal)===null
    // A legacy writer might not hold the lock. If we observe such a race,
    // retain the now-unique old data unless storage was deliberately cleared.
    if(currentRaw!==null&&storage.getItem(journal)===null)writeRecovery(storage,key,journal,raw,true)
  }catch{}
  return false
}
export function saveWorkspace(storage,key,tabId,workspace,expectedStamp,expectedVersion,{exclusive=false}={}) {
  const envelope=makeEnvelope(workspace,expectedVersion)
  const serialized=JSON.stringify(envelope)
  const journal=key+'.recovery.'+tabId
  const currentRaw=storage.getItem(key)
  if(currentRaw===null&&expectedStamp!==null)return clearedResult()
  let current
  // The save path only needs the verified envelope metadata. Do not re-run
  // every saved text comparison on each keystroke merely to check a stamp.
  try{current=parseStoredEnvelope(currentRaw,false)}catch{const recorded=writeRecovery(storage,key,journal,serialized,currentRaw!==null);return recorded.ok?{ok:false,reason:'conflict',journal}:recorded}
  if((current?.stamp??null)!==expectedStamp||(current?.version??0)!==expectedVersion) {
    const recorded=writeRecovery(storage,key,journal,serialized,currentRaw!==null)
    return recorded.ok?{ok:false,reason:'conflict',journal}:recorded
  }
  if(exclusive) {
    // All shared writes MUST use the same exclusive lock to take this path.
    // setItem is atomic on failure; replacing the shared record directly avoids
    // requiring two full workspace copies. Preserve non-identical journals.
    try{if(currentRaw!==null&&storage.getItem(journal)===currentRaw)storage.removeItem(journal)}catch{}
    try{storage.setItem(key,serialized)}catch(error){
      // If the shared write fails, try to leave the unsaved work recoverable.
      // Never delete previous unique recovery material to make quota space.
      try{writeRecovery(storage,key,journal,serialized,currentRaw!==null)}catch{}
      throw error
    }
  }else {
    // Without an exclusive lock, always retain a separate journal in case a
    // concurrent writer replaces the shared copy after our stamp check.
    const recorded=writeRecovery(storage,key,journal,serialized,currentRaw!==null)
    if(!recorded.ok)return recorded
    // A competing legacy tab can commit while the potentially large recovery
    // record is being written. Check again before replacing shared storage.
    // There is still no atomic compare-and-set without Web Locks; retain this
    // tab's distinct journal to recover from a later overwrite.
    const nowRaw=storage.getItem(key)
    if(nowRaw===null&&currentRaw!==null){
      removeExactJournal(storage,journal,serialized)
      return clearedResult()
    }
    if(nowRaw!==currentRaw)return {ok:false,reason:'conflict',journal}
    storage.setItem(key,serialized)
  }
  // Exact-byte verification also catches a write with the same stamp but
  // different contents, without re-parsing a large workspace a second time.
  const committed=storage.getItem(key)
  if(committed===null){removeExactJournal(storage,journal,serialized);return clearedResult()}
  if(committed!==serialized){
    if(exclusive){const recorded=writeRecovery(storage,key,journal,serialized,true);if(!recorded.ok)return recorded}
    return {ok:false,reason:'conflict',journal}
  }
  // Keep this tab's journal until a clean close/new load so concurrent writes
  // cannot silently erase recovery material.
  return {ok:true,stamp:envelope.stamp,version:envelope.version,at:envelope.at,journal:exclusive?null:journal}
}
export function recoveryKeys(storage,key,{metadataOnly=false}={}) {
  const results=[]
  for(let i=0;i<storage.length;i++) {
    const k=storage.key(i)
    if(k?.startsWith(key+'.recovery.'))try{
      const entry=parseStoredEnvelope(storage.getItem(k),!metadataOnly)
      if(entry)results.push({key:k,at:entry.at,stamp:entry.stamp,...(!metadataOnly?{workspace:entry.workspace}:{})})
    }catch{}
  }
  return results.sort((a,b)=>b.at-a.at)
}

// If an envelope is damaged, keep its original bytes available for manual
// recovery rather than presenting a silently truncated valid document.
export function unreadableWorkspaceRecords(storage,key) {
  const results=[]
  const keys=[key]
  for(let i=0;i<storage.length;i++) {
    const name=storage.key(i)
    if(name?.startsWith(key+'.recovery.'))keys.push(name)
  }
  for(const name of keys) {
    const raw=storage.getItem(name)
    if(raw!==null)try{parseStoredEnvelope(raw,false)}catch{results.push({key:name,raw,primary:name===key})}
  }
  return results
}
