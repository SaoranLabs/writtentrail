import { reviewText, reviewHighlights } from './antonio.mjs?v=20261224-6'
import { wordCount, rewriteChangePercent } from './review.mjs?v=20261224-6'
import { checkFidelity } from './fidelity.mjs?v=20261224-6'
import { LOCAL_LIMITS } from './local-ai.mjs?v=20261224-6'
import { exactSelection, applyPassage, preflightPassage } from './passage.mjs?v=20261224-6'
import { MAX_TEXT, MODES, uid, defaultWorkspace, validateImportedWorkspace, addDraft, removeDraft, updateDraft, checkpoint,
  restoreVersion, withProposal, comparison, decide, decideAll, allReviewed, workspaceKey, loadWorkspace,
  saveWorkspace, saveRecoveryOnly, replaceDamagedPrimary, pruneOwnMatchingJournal, recoveryKeys, unreadableWorkspaceRecords, mergeBackup, restoreBackup, serializeWorkspaceBackup, MAX_BACKUP_BYTES, MAX_HISTORY } from './workspace.mjs?v=20261224-6'

const $=id=>document.getElementById(id)
const $$=selector=>Array.from(document.querySelectorAll(selector))
const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
const btn=(label,fn,cls='button small secondary')=>{const b=node('button',cls,label);b.type='button';b.addEventListener('click',fn);return b}
const setHidden=(id,hidden)=>{$(id).hidden=hidden}
// Attachments can be rendered by an HTTPS document viewer rather than file:.
// Only the self-contained build sets this marker. A hosted connection failure
// must continue to show the private sign-in gate, not enter preview mode.
const offline=document.documentElement.dataset.writtentrailPreview==='standalone'
// This explicitly marked distribution is a browser-only Site, not a fallback
// that circumvents the original application's authenticated server mode.
const localSite=document.documentElement.dataset.writtentrailMode==='site'
const tabId=uid()
let session=null,storage=null,key=null,workspace=null,stamp=null,version=0,dirty=false,saveTask=null,conflict=false,userEpoch=0
let currentPage='workspace',tool='checks',checkRun=null,focusedFinding=null,cleanView=false,decisionUndo=[],request=null,changeLimit=40
let toastTimer,metricCache=null,manualGuardCache=null
let storagePaused=false,damagedStorage=false,legacyRaw=null
const manualBuffers=new Map()
// Text typed into the manual comparison or profile form isn't part of the
// workspace until Compare/Save. Warn before exporting or replacing it.
function hasUnsentManual(draftId=null){
  return [...manualBuffers].some(([id,value])=>(draftId===null||id===draftId)&&value.trim()&&value!==workspace?.drafts.find(d=>d.id===id)?.proposal)
}
function hasUnsentProfile(){
  const name=$('profile-name').value,text=$('profile-text').value,id=$('profile-edit-id').value
  const saved=workspace?.profiles.find(p=>p.id===id)
  return Boolean(name.trim()||text.trim())&&(!saved||saved.name!==name.trim()||saved.text!==text)
}
function confirmBackupExcludesUnsent(w,draftId=null){
  if(w!==workspace)return true
  return (!hasUnsentManual(draftId)&&!hasUnsentProfile())||confirm('Uncompared suggestions or unsaved writing-profile edits are not included in a backup. Compare or save them first, or export the workspace without those edits. Continue without them?')
}
const passageSelections=new Map(), contextChoices=new Map()
let backupMode='copies', contextLimit=25, backupReadId=0, pendingRestore=null
let backupCopyGeneration=0, backupCopyJob=null
let textImportReadId=0,textCopyGeneration=0
function invalidateTransientTextActions(){textImportReadId++;textCopyGeneration++}
let localAI=null,localStatusPending=false
const authSignalKey='writtentrail.web.auth-event.v1'
function broadcastAuth(userId){try{window.localStorage.setItem(authSignalKey,JSON.stringify({userId,stamp:uid()}))}catch{}}
function invalidateTab(message){
  if(!workspace||session?.mode!=='hosted')return
  saveNow()
  // Preserve an unsaved/conflicting tab until the user exports it. Block
  // all server actions when its identity no longer matches the cookie.
  request?.controller.abort();userEpoch++;request=null;saveTask=null
  if(dirty){session={...session,ai:{available:false,message}};status('Account changed — export backup','error');alertWorkspace(message+' Export this tab’s backup before closing.');$('sign-out').disabled=true;renderAI();return}
  workspace=null;session=null;key=null;checkRun=null;clearPrivateUI();showGate(message)
}
const fmtDate=v=>new Date(v).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})
const active=()=>workspace?.drafts.find(d=>d.id===workspace.activeId)??workspace?.drafts[0]
const update=(d)=>{workspace=updateDraft(workspace,d);scheduleSave()}
function toast(message){const t=$('toast');t.textContent=message;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,3800)}
function savedNotice(message){toast(dirty?message+' — not yet saved to browser. Check the save status.':message+' — saved locally.')}
function status(label,state='saved'){$('save-status').dataset.status=state;$('save-status').lastElementChild.textContent=label}
function alertWorkspace(message){$('workspace-alert-text').textContent=message;setHidden('workspace-alert',false)}
function requestStatus(message='',error=false){const e=$('request-status');e.textContent=message;e.classList.toggle('error',error)}
function reviewStatus(message='',error=false){const e=$('review-status');e.textContent=message;e.classList.toggle('error',error)}
function showManualPanel(open=false){setHidden('manual-panel',!open);$('manual-open').setAttribute('aria-expanded',String(open))}
function getStorage(){try{const s=window.localStorage;s.length;return s}catch{return null}}
function refreshRecoveryNotice(){
  try{
    if(storage&&key&&recoveryKeys(storage,key,{metadataOnly:true}).some(journal=>journal.stamp!==stamp)){
      alertWorkspace('Other saved recovery copies are available in History. Export unique copies before removing them.')
    }else if(legacyRaw)alertWorkspace('The comparison engine was updated. Original text and proposals are preserved; previous incompatible decisions need review. Download the pre-update browser record in History if needed.')
    else setHidden('workspace-alert',true)
  }catch{alertWorkspace('Your workspace was saved, but recovery records could not be checked. Export a backup before closing.')}
}
function pauseAfterStorageDeletion(){
  if(storagePaused||!workspace)return
  cancelRestore();clearBackupPaste(true);storagePaused=true;const wasRunning=!!request;request?.controller.abort();userEpoch++;request=null;saveTask=null
  if(wasRunning)requestStatus('Request stopped because browser storage was cleared. Your open draft is unchanged.',true)
  conflict=true;dirty=true
  status('Storage cleared — saving paused','error')
  alertWorkspace('Browser storage was cleared. This tab has stopped saving to avoid recreating deleted data. Export a backup if you need your open work, then reload from History.')
  renderAI()
  if(currentPage==='history')renderHistory()
}
function saveNow(){
  if(!dirty||!workspace||storagePaused)return
  if(!storage||!key){status('Not saved','error');alertWorkspace('Browser storage is unavailable. Export a backup to keep your work.');return}
  // Check before writing a journal: the storage event might not have arrived yet.
  try{if((stamp!==null||damagedStorage)&&storage.getItem(key)===null){pauseAfterStorageDeletion();return}}catch{
    status('Not saved','error');alertWorkspace('Browser storage could not be read. Export a backup to keep your open work.');return
  }
  if(conflict){
    try{const result=saveRecoveryOnly(storage,key,tabId,workspace,version,{expectedStamp:stamp,expectedPrimary:damagedStorage});if(!result.ok&&result.reason==='storage-cleared'){pauseAfterStorageDeletion();return}}catch{}
    status('Conflict — backup needed','error');return
  }
  try{
    // Keep journal-first writes even under a lock: older open releases may
    // still write without that lock. Do not delete other tabs' recovery data.
    const saved=saveWorkspace(storage,key,tabId,workspace,stamp,version)
    if(!saved.ok&&saved.reason==='storage-cleared'){pauseAfterStorageDeletion();return}
    if(!saved.ok){conflict=true;status('Conflict — backup needed','error');alertWorkspace('Another tab saved a different workspace. Your current changes have not replaced it. Export this copy or recover from History.');return}
    stamp=saved.stamp;version=saved.version;dirty=false;status(offline?'Saved in preview':'Saved locally');refreshRecoveryNotice()
  }catch(e){status('Not saved','error');alertWorkspace('Your work is still open, but browser storage could not save it. Export a backup now before closing.')}
}
function scheduleSave(){
  if(pendingRestore)cancelRestore('The open workspace changed. Select the backup again before restoring.')
  dirty=true
  if(storagePaused)return
  if(conflict){saveNow();return}
  status('Saving…','saving')
  if(navigator.locks?.request && key){
    const epoch=userEpoch,lockedKey=key
    if(!saveTask)saveTask=navigator.locks.request(lockedKey,{mode:'exclusive'},()=>{if(epoch===userEpoch&&key===lockedKey)saveNow()}).catch(()=>{if(epoch===userEpoch&&key===lockedKey)saveNow()}).finally(()=>{if(epoch===userEpoch){saveTask=null;if(dirty&&!conflict&&storage&&$('save-status').dataset.status==='saving')saveNow()}})
  }else saveNow()
}
window.addEventListener('beforeunload',event=>{
  if(dirty||hasUnsentManual()||hasUnsentProfile()){
    event.preventDefault();event.returnValue=''
  }
})
window.addEventListener('pagehide',event=>{
  invalidateTransientTextActions()
  // Back-forward cache may preserve the DOM, including pasted private JSON.
  cancelRestore();clearBackupPaste(true)
  if(!workspace||storagePaused)return
  if(!dirty){
    // Only a clean, departing tab can relinquish its matching journal;
    // retain all unique recovery data and do not prune absent a Web Lock.
    if(!event.persisted&&navigator.locks?.request&&storage&&key&&!conflict){
      const storageRef=storage,keyRef=key,expected=stamp
      navigator.locks.request(keyRef,{mode:'exclusive',ifAvailable:true},lock=>{
        if(lock&&expected===stamp&&!dirty&&!conflict&&!storagePaused)pruneOwnMatchingJournal(storageRef,keyRef,tabId,{exclusive:true})
      }).catch(()=>{})
    }
    return
  }
  if(navigator.locks?.request&&saveTask){
    try{if(storage&&key){const result=saveRecoveryOnly(storage,key,tabId,workspace,version,{expectedStamp:stamp,expectedPrimary:damagedStorage});if(!result.ok&&result.reason==='storage-cleared')pauseAfterStorageDeletion()}}catch{}
  }else saveNow()
})
window.addEventListener('storage',event=>{
  if(event.storageArea&&event.storageArea!==storage)return
  if(workspace&&(event.key===null||(event.key===key&&event.newValue===null))){
    pauseAfterStorageDeletion();return
  }
  if(event.key===authSignalKey&&workspace&&session?.mode==='hosted'){
    try{const change=JSON.parse(event.newValue);if(change.userId!==session.user.id)invalidateTab('The account changed in another tab. Enter your own invitation code to continue.')}catch{}
    return
  }
  if(event.key===key&&workspace&&!storagePaused){
    try{const latest=loadWorkspace(storage,key);if(latest.stamp!==stamp){
      cancelRestore();conflict=true;dirty=true;saveNow();status('Other tab edited','error')
      alertWorkspace('Another tab changed this workspace. This tab keeps its own copy; export it before loading the saved version in History.')
    }}catch{cancelRestore();status('Storage changed','error')}
  }
})
function clearPrivateUI(){
  invalidateTransientTextActions()
  cancelRestore();clearBackupPaste(true);manualBuffers.clear();passageSelections.clear();contextChoices.clear()
  for(const id of ['original','manual-text','profile-edit-id','profile-name','profile-text','purpose','preserve'])$(id).value=''
  for(const id of ['check-highlight','criteria-list','diff-output','change-list','review-meta','history-list','history-drafts','profile-list','recovery-list','draft-select','profile','privacy-summary','request-status','review-status','check-freshness','highlight-label'])$(id).replaceChildren()
  for(const id of ['check-results','revision-results','workspace-alert'])setHidden(id,true)
  showManualPanel()
  $('original-count').textContent='0 words · 0 characters';$('history-for').textContent='';$('toast').hidden=true
}
function loadForUser(user){
  metricCache=null;manualGuardCache=null;clearPrivateUI();storage=getStorage();key=workspaceKey(user.id);stamp=null;version=0;conflict=false;dirty=false;storagePaused=false;damagedStorage=false;legacyRaw=null;checkRun=null;focusedFinding=null;cleanView=false;decisionUndo=[];changeLimit=40
  try{
    const loaded=storage?loadWorkspace(storage,key):{workspace:defaultWorkspace(),stamp:null,version:0}
    workspace=loaded.workspace;stamp=loaded.stamp;version=loaded.version
    if(storage){
      status(stamp?'Saved locally':'Ready to write')
      const journals=recoveryKeys(storage,key,{metadataOnly:true}).filter(x=>x.stamp!==stamp)
      if(workspace.drafts.some(d=>d.reviewNeedsFreshReview||d.history.some(h=>h.reviewNeedsFreshReview)))try{
        const raw=storage.getItem(key),saved=JSON.parse(raw)?.workspace
        if(saved?.drafts?.some(d=>d.reviewPlanVersion!==workspace.drafts.find(x=>x.id===d.id)?.reviewPlanVersion||d.history?.some(h=>h.reviewPlanVersion===undefined)))legacyRaw=raw
      }catch{}
      if(legacyRaw)alertWorkspace('Updated review rules require fresh decisions on earlier proposals. Your original text and proposals are preserved. The pre-update browser record is available in History.')
      else if(journals.length)alertWorkspace('Other saved recovery copies are available in History. Export unique copies before removing them.')
      else setHidden('workspace-alert',true)
    }else{status('Not saved','error');alertWorkspace('Browser storage is unavailable. Export backups to avoid losing your work.')}
  }catch(e){workspace=defaultWorkspace();conflict=true;damagedStorage=true;status('Recovery needed','error');alertWorkspace('The saved workspace could not be read. Do not overwrite it; see History recovery and export the current draft.')}
}
async function api(path,options={}){
  if(localSite)throw Error('This browser-only site has no remote writing service. Your draft is unchanged.')
  const res=await fetch(path,{credentials:'same-origin',cache:'no-store',...options})
  let data
  try{data=await res.json()}catch{throw Error('The service returned an unreadable response. Your draft is unchanged.')}
  if(!res.ok)throw Error(typeof data.error==='string'?data.error:typeof data.message==='string'?data.message:'The request could not be completed. Please try again.')
  return data
}
function showGate(message,error=false){
  setHidden('authenticated-app',true);setHidden('gate',false);$('gate-message').textContent=message
  setHidden('gate-direct-link',true)
  setHidden('login-form',error);setHidden('gate-retry',!error);$('gate-status').textContent=''
  $$('.nav-link').forEach(b=>b.disabled=true);$('account-name').textContent='';setHidden('sign-out',true);status(error?'Offline':'Private access','saving')
}
function enter(s){
  userEpoch++;saveTask=null;session=s
  if(!s.authenticated||!s.user){showGate('Enter your personal invitation code to open your private workspace.');return}
  setHidden('gate',true);setHidden('authenticated-app',false);$('account-name').textContent=s.user.name;setHidden('sign-out',s.mode!=='hosted')
  $$('.nav-link').forEach(b=>b.disabled=false)
  loadForUser(s.user);applyAppearance();renderWorkspace();renderSettings();goPage('workspace');goTool('checks')
}
async function connect(){
  // GitHub Pages cannot set a frame-ancestors HTTP header through this meta
  // CSP. Refuse framed workspace startup before reading any saved drafts.
  if(localSite&&window.top!==window.self){showGate('The workspace cannot open inside another page. Open WrittenTrail directly to protect your browser drafts.',true);setHidden('gate-retry',true);setHidden('gate-direct-link',false);status('Open directly','error');return}
  if(localSite){enter({authenticated:true,user:{id:'site-local',name:'This browser'},mode:'site',ai:{available:false,message:'Checking your browser’s on-device AI support…'}});void refreshLocalAI();return}
  if(offline){enter({authenticated:true,user:{id:'preview-local',name:'Offline preview'},mode:'preview',ai:{available:false,message:'Offline preview — AI rewriting is unavailable.'}});return}
  try{const s=await api('/api/session',{signal:AbortSignal.timeout(8000)});enter(s)}
  catch(e){showGate('The connection could not be established. Check the service and try again.',true);$('gate-status').textContent=e.message}
}
$('login-form').addEventListener('submit',async e=>{
  e.preventDefault()
  const code=$('invite-code').value
  const submit=e.target.querySelector('button');submit.disabled=true;$('gate-status').textContent='Opening workspace…'
  try{const s=await api('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code}),signal:AbortSignal.timeout(10000)});$('invite-code').value='';if(s.authenticated&&s.mode==='hosted')broadcastAuth(s.user.id);enter(s)}
  catch(error){$('gate-status').textContent=error.message}
  finally{submit.disabled=false}
})
$('gate-retry').addEventListener('click',connect)
$('sign-out').addEventListener('click',async()=>{
  if(session?.mode!=='hosted')return
  if(dirty)saveNow()
  if(dirty){toast('Unsaved changes remain. Export a backup and resolve the storage issue before signing out.');goPage('history');return}
  request?.controller.abort();userEpoch++;saveTask=null;setHidden('authenticated-app',true);$('sign-out').disabled=true
  try{await api('/api/logout',{method:'POST',headers:{'Content-Type':'application/json','X-WrittenTrail-User':session.user.id},body:'{}',signal:AbortSignal.timeout(8000)})}
  catch(e){setHidden('authenticated-app',false);$('sign-out').disabled=false;toast('Sign-out failed. Your work remains open.');return}
  if(session?.mode==='hosted')broadcastAuth(null);$('sign-out').disabled=false;workspace=null;session=null;key=null;checkRun=null;request=null;clearPrivateUI();showGate('Signed out. To reopen your local drafts, use your invitation code on this device.')
})
function goPage(page){
  if(page!==currentPage)invalidateTransientTextActions()
  if(page!=='history'&&currentPage==='history'){cancelRestore();clearBackupPaste(true)}
  currentPage=page
  for(const id of ['workspace','history','settings','safety']){setHidden(id+'-page',page!==id);$('nav-'+id).classList.toggle('active',page===id);$('nav-'+id).setAttribute('aria-current',page===id?'page':'false')}
  if(page==='history')renderHistory()
  if(page==='settings')renderSettings()
}
$$('.nav-link').forEach(b=>b.addEventListener('click',()=>workspace&&goPage(b.dataset.page)))
document.querySelector('.brand').addEventListener('click',e=>{e.preventDefault();if(workspace)goPage('workspace')})
for(const [id,page] of [['settings-safety','safety'],['safety-history','history'],['safety-profiles','settings']]){
  $(id).addEventListener('click',()=>{if(workspace)goPage(page)})
}
const toolIds=['checks','paraphrase','revisions']
const toolPanels={checks:'checks-view',paraphrase:'paraphrase-view',revisions:'revision-view'}
function goTool(next,focus=false){
  if(!toolIds.includes(next))return
  if(next!==tool)textCopyGeneration++
  tool=next
  for(const id of toolIds){
    const b=$('tab-'+id);b.classList.toggle('active',next===id);b.setAttribute('aria-selected',String(next===id));b.tabIndex=next===id?0:-1
    setHidden(toolPanels[id],next!==id)
  }
  if(focus)$('tab-'+next).focus()
}
for(const id of toolIds)$('tab-'+id).addEventListener('click',()=>goTool(id))
$('open-color-review').addEventListener('click',()=>goTool('revisions',true))
$('open-paraphrase').addEventListener('click',()=>goTool('paraphrase',true))
document.querySelector('.tool-tabs').addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
  e.preventDefault()
  const next=e.key==='Home'?'checks':e.key==='End'?'revisions':toolIds[(toolIds.indexOf(tool)+(e.key==='ArrowRight'?1:toolIds.length-1))%toolIds.length]
  goTool(next,true)
})
function proposalReady(message){
  requestStatus(message);reviewStatus(message)
  if(currentPage==='workspace'&&tool==='paraphrase')goTool('revisions',true)
  else if(currentPage!=='workspace'||tool!=='revisions')toast('Revision ready. Open Color Review to inspect it.')
}
function renderCounts(){
  const d=active()
  if(!d)return
  $('original-count').textContent=wordCount(d.original).toLocaleString()+' words · '+d.original.length.toLocaleString()+' characters'
}
function renderDraftSelect(){
  $('draft-select').replaceChildren(...workspace.drafts.map(d=>{const opt=node('option','',d.title);opt.value=d.id;return opt}))
  $('draft-select').value=active().id
}
function switchDraft(id){
  if(!workspace.drafts.some(d=>d.id===id))return
  workspace={...workspace,activeId:id};checkRun=null;focusedFinding=null;cleanView=false;decisionUndo=[];changeLimit=40;contextLimit=25
  scheduleSave();renderWorkspace()
}
$('draft-select').addEventListener('change',()=>switchDraft($('draft-select').value))
function renderWorkspace(){
  if(!workspace)return
  renderDraftSelect();$('original').value=active().original;renderCounts();renderOptions();renderChecks();renderRevision()
  $('manual-text').value=manualBuffers.get(active().id)??active().proposal??'';showManualPanel();requestStatus('');reviewStatus('')
}
$('original').addEventListener('input',()=>{
  const d=active();if(!d)return
  const v=$('original').value
  if(v.length>MAX_TEXT){$('original').value=d.original;toast('The draft limit is 32,000 characters.');return}
  const wasStale=d.proposal!==null&&d.basis!==d.original
  update({...d,original:v,updatedAt:Date.now()})
  renderCounts();if(checkRun){checkRun=null;renderChecks()}
  passageSelections.delete(d.id);contextChoices.delete(d.id);renderAI()
  if(d.proposal!==null&&wasStale!==(d.basis!==v))renderRevision()
})
$('new-draft').addEventListener('click',()=>{
  try{workspace=addDraft(workspace,'Untitled draft');scheduleSave();checkRun=null;decisionUndo=[];renderWorkspace();$('original').focus()}
  catch(e){toast(e.message)}
})
$('rename-draft').addEventListener('click',()=>{
  const d=active();const title=prompt('Draft name',d.title)
  if(title===null)return
  if(!title.trim()||title.length>120){toast('Enter a name of up to 120 characters.');return}
  update({...d,title:title.trim()});renderDraftSelect()
})
const example='The student council surveyed 48 students about the library opening hours. According to the survey, 31 students preferred a later closing time. According to the survey, most respondents studied after school. According to the survey, several students also used the library on Saturdays. The findings suggest that extending the hours could improve access, although staffing costs and demand need further review.\n\n“Access to a quiet study space matters,” one student explained. The council did not recommend changing the schedule until staff had been consulted.'
$('sample-button').addEventListener('click',()=>{
  if(active().original.trim()||active().proposal!==null){
    try{workspace=addDraft(workspace,'Example draft',example)}catch(e){toast(e.message);return}
  }else{workspace=updateDraft(workspace,{...active(),title:'Example draft',original:example,updatedAt:Date.now()})}
  scheduleSave();checkRun=null;decisionUndo=[];renderWorkspace();goTool('checks');runChecks()
})
$('import-button').addEventListener('click',()=>{textImportReadId++;$('import-file').click()})
$('import-file').addEventListener('change',async()=>{
  const file=$('import-file').files?.[0],epoch=userEpoch,readId=++textImportReadId,previous=workspace;$('import-file').value='';if(!file)return
  const current=()=>epoch===userEpoch&&readId===textImportReadId&&!!workspace&&workspace===previous&&currentPage==='workspace'
  if(!current())return
  if(file.size>128000||!/\.(txt|md)$/i.test(file.name)){toast('Choose a TXT or Markdown file within the 32,000-character limit.');return}
  try{const text=await file.text();if(!current())return;if(!text.trim()||text.length>MAX_TEXT||text.includes('\u0000'))throw Error('The file is empty, too long, or not readable text.')
    if(active().original.trim()||active().proposal!==null)workspace=addDraft(workspace,file.name.replace(/\.[^.]+$/,'').slice(0,120),text)
    else workspace=updateDraft(workspace,{...active(),title:file.name.replace(/\.[^.]+$/,'').slice(0,120),original:text})
    scheduleSave();checkRun=null;decisionUndo=[];renderWorkspace();toast('Text imported without replacing another draft.')
  }catch(e){if(current())toast(e.message)}
})
function historyCapacity(d){return d.history.length<MAX_HISTORY||confirm('This draft already has '+MAX_HISTORY+' saved versions. The oldest version will be removed when a new version is saved. Export a backup first if you need to retain it. Continue?')}
function saveVersion(){
  if(!active().original.trim()&&active().proposal===null){toast('Write something before saving a version.');return}
  if(!historyCapacity(active()))return
  update(checkpoint(active(),'Manual checkpoint'));savedNotice('Version captured');if(currentPage==='history')renderHistory()
}
$('save-version').addEventListener('click',saveVersion);$('history-save').addEventListener('click',saveVersion)
async function copyText(text){
  const epoch=userEpoch,copyId=++textCopyGeneration,previous=workspace
  const current=()=>epoch===userEpoch&&copyId===textCopyGeneration&&!!workspace&&workspace===previous&&currentPage==='workspace'
  if(!current())return
  try{await navigator.clipboard.writeText(text);if(current())toast('Copied.')}
  catch{
    // A denied native clipboard request may finish after the user moves on.
    // Do not issue a second copy of old text or show a stale notification.
    if(!current())return
    const field=document.createElement('textarea');field.value=text;field.setAttribute('aria-label','Copy text');field.className='clipboard-fallback';document.body.append(field)
    try{field.select();if(!document.execCommand('copy'))throw Error();toast('Copied.')}catch{toast('Clipboard unavailable. Use Download instead.')}finally{field.value='';field.remove()}
  }
}
$('copy-original').addEventListener('click',()=>copyText(active().original))
function download(text,name,mime='text/plain;charset=utf-8'){
  const url=URL.createObjectURL(new Blob([text],{type:mime}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
}
function backupDownload(w=workspace,draftId=null){
  if(!confirmBackupExcludesUnsent(w,draftId))return false
  try{download(serializeWorkspaceBackup(w,draftId?{draftId,includeAllProfiles:false}:{}),'WrittenTrail-backup-'+(draftId?'draft-':'')+new Date().toISOString().slice(0,10)+'.json','application/json');toast('Backup download requested — verify the file in your browser downloads.'+(draftId?' This draft backup includes only its linked writing profile, if any.':''));return true}
  catch(e){toast('Backup could not be exported. '+e.message);return false}
}
for(const id of ['backup-button','history-export','settings-export','safety-export'])$(id).addEventListener('click',()=>backupDownload())
function badgeClass(state){
  const s=state.toLowerCase()
  if(s.includes('partial'))return 'partial';if(s.includes('pattern')||s.includes('match found'))return 'pattern'
  if(s.includes('none')||s.includes('measured')||s.includes('context'))return 'measured';return ''
}
function getContextChoices(d){
  const prior=contextChoices.get(d.id)
  if(prior?.text===d.original)return prior
  const current={text:d.original,exclusions:[],inclusions:[]};contextChoices.set(d.id,current);return current
}
function selectOriginal(d){const el=$('original');return exactSelection(d.original,el.value,el.selectionStart,el.selectionEnd)}
function renderContexts(r){
  const d=active(),choices=getContextChoices(d),list=$('context-list'),contexts=r.contexts??[]
  $('context-summary').textContent='Context review ('+contexts.length+' active ranges)'
  list.replaceChildren()
  const show=contexts.slice(0,contextLimit)
  for(const c of show){
    const snippet=d.original.slice(c.start,c.end)
    const action=c.source==='manual'?btn('Remove context',()=>{choices.exclusions=choices.exclusions.filter(x=>!(x.start<c.end&&x.end>c.start&&x.kind===c.kind));runChecks()},'button small tertiary'):btn('Include in analysis',()=>{if(choices.inclusions.length>=100){$('context-status').textContent='Reset context overrides before adding more.';return}choices.inclusions.push({start:c.start,end:c.end});runChecks()},'button small tertiary')
    list.append(listItem(c.kind+' · '+(c.source==='manual'?'marked by you':'automatic'),snippet.slice(0,220)+(snippet.length>220?'…':'')+' — '+c.reason,[action]))
  }
  if(!contexts.length)list.append(node('p','muted','No active context exclusions.'))
  if(contexts.length>contextLimit)list.append(btn('Show '+Math.min(25,contexts.length-contextLimit)+' more ranges',()=>{contextLimit+=25;renderContexts(r)}))
  $('reset-context').disabled=!choices.exclusions.length&&!choices.inclusions.length
  $('context-status').textContent=choices.inclusions.length?choices.inclusions.length+' automatic context override(s).':''
}
$('mark-context').addEventListener('click',()=>{
  const d=active(),selected=selectOriginal(d)
  if(!selected){$('context-status').textContent='Select the exact source passage in the original draft first.';return}
  const choices=getContextChoices(d)
  if(choices.exclusions.length>=100){$('context-status').textContent='Reset some manual context ranges before adding more.';return}
  const kind=$('context-kind').value
  if(!choices.exclusions.some(c=>c.start===selected.start&&c.end===selected.end&&c.kind===kind))choices.exclusions.push({...selected,kind})
  runChecks()
})
$('reset-context').addEventListener('click',()=>{contextChoices.delete(active().id);contextLimit=25;runChecks()})
function renderChecks(){
  const d=active()
  $('check-language').value=d.options.language
  const valid=checkRun&&checkRun.text===d.original&&checkRun.language===d.options.language&&checkRun.id===d.id
  setHidden('check-empty',!!valid);setHidden('check-results',!valid)
  $('check-freshness').textContent=valid?'Up to date':''
  if(!valid)return
  const r=checkRun.result
  $('finding-count').textContent=String(r.findings.filter(f=>f.kind==='pattern').length)
  $('coverage-count').textContent=String(r.proseWords??r.words)
  $('limited-count').textContent=String(r.checks.filter(c=>/limited|unavailable|not assessable/i.test(c.state)).length)
  $('criteria-list').replaceChildren()
  r.checks.forEach((check,i)=>{
    const box=node('details','criterion');const summary=node('summary');summary.append(node('span','check-name',String(i+1).padStart(2,'0')+' · '+check.title),node('span','badge '+badgeClass(check.state),check.state));box.append(summary)
    const body=node('div','criterion-body');body.append(node('p','',check.description),node('p','',check.reason))
    if(check.key==='history'&&active().history.length){body.append(node('p','',active().history.length+' saved snapshot(s) in this workspace. They may include imported records; this is not an independently verified history of how the work was written.'),btn('Open saved versions',()=>goPage('history'),'text-button'))}
    for(const f of r.findings.filter(f=>f.key===check.key)){
      body.append(btn(f.reason,()=>{focusedFinding=f.id;renderEvidence();$('highlight-label').textContent=check.title;const selected=$('check-highlight').querySelector('.focused');selected?.scrollIntoView({block:'nearest',behavior:'smooth'})},'finding-button'))
    }
    box.append(body);$('criteria-list').append(box)
  })
  renderContexts(r);renderEvidence()
}
function renderEvidence(){
  if(!checkRun)return
  const root=$('check-highlight');root.replaceChildren()
  for(const seg of reviewHighlights(checkRun.text,checkRun.result.findings)){
    if(!seg.ids.length){root.append(document.createTextNode(seg.text));continue}
    const onlyContext=seg.ids.every(id=>checkRun.result.findings.find(f=>f.id===id)?.kind==='context');const mark=node('mark',(onlyContext?'context-mark ':'')+(seg.ids.includes(focusedFinding)?'focused':''),seg.text);root.append(mark)
  }
  if(!focusedFinding)$('highlight-label').textContent='All observed passages'
}
function runChecks(){
  const d=active()
  if(!d.original.trim()){toast('Add text to run the checks.');return}
  try{checkRun={id:d.id,text:d.original,language:d.options.language,result:reviewText(d.original,{language:d.options.language,...getContextChoices(d)})};focusedFinding=null;renderChecks()}
  catch(e){toast(e.message)}
}
$('run-checks').addEventListener('click',runChecks)
$('clear-highlight').addEventListener('click',()=>{focusedFinding=null;renderEvidence()})
$('check-language').addEventListener('change',()=>{const d=active();update({...d,options:{...d.options,language:$('check-language').value}});checkRun=null;renderChecks()})
function renderOptions(){
  const d=active();if(!d)return
  $$('.mode-button').forEach(b=>{const yes=b.dataset.mode===d.options.mode;b.classList.toggle('active',yes);b.setAttribute('aria-pressed',String(yes))})
  $('custom-target').checked=d.options.custom;$('amount').value=String(d.options.amount);$('amount').disabled=!d.options.custom;$('amount-label').value=d.options.amount+'%';$('amount-label').textContent=d.options.amount+'%'
  $('tone').value=d.options.tone;$('purpose').value=d.options.purpose;$('preserve').value=d.options.preserveTerms
  $('profile').replaceChildren(...[{id:'',name:localSite?'None — no sample used':'None — no sample sent'},...workspace.profiles].map(p=>{const opt=node('option','',p.name);opt.value=p.id;return opt}))
  $('profile').value=workspace.profiles.some(p=>p.id===d.options.profileId)?d.options.profileId:''
  $('tone').querySelector('option[value=sample]').disabled=!$('profile').value
  if(d.options.tone==='sample'&&!$('profile').value)$('tone').value='clear'
  renderAI()
}
function setOptions(patch){const d=active();update({...d,options:{...d.options,...patch}});renderOptions()}
$$('.mode-button').forEach(b=>b.addEventListener('click',()=>setOptions({mode:b.dataset.mode,custom:false,amount:MODES[b.dataset.mode]})))
$('custom-target').addEventListener('change',()=>setOptions({custom:$('custom-target').checked,amount:$('custom-target').checked?active().options.amount:MODES[active().options.mode]}))
$('amount').addEventListener('input',()=>setOptions({amount:Number($('amount').value)}))
$('tone').addEventListener('change',()=>{const tone=$('tone').value;setOptions({tone,...(tone==='sample'?{}:{profileId:''})})})
$('profile').addEventListener('change',()=>{const profileId=$('profile').value;setOptions({profileId,tone:profileId?'sample':active().options.tone==='sample'?'clear':active().options.tone})})
for(const [id,name] of [['purpose','purpose'],['preserve','preserveTerms']])$(id).addEventListener('input',()=>{const d=active();update({...d,options:{...d.options,[name]:$(id).value}});renderAI()})
async function refreshLocalAI(){
  if(!localSite||session?.mode!=='site'||localStatusPending||request)return
  localStatusPending=true
  renderAI()
  try{
    localAI??=await import('./local-ai.mjs?v=20261224-6')
    const availability=await localAI.getLocalAIStatus()
    if(!availability||typeof availability.available!=='boolean'||typeof availability.message!=='string')throw Error('Invalid status')
    session.ai=availability
  }catch{
    session.ai={available:false,message:'On-device AI is unavailable in this browser right now. Antonio Checks and manual comparison are ready to use.'}
  }finally{
    localStatusPending=false;renderAI();renderSettings()
  }
}
$('recheck-ai').addEventListener('click',()=>void refreshLocalAI())
window.addEventListener('focus',()=>void refreshLocalAI())
function selectedPassage(d){
  const selected=passageSelections.get(d.id)
  return selected?.source===d.original?selected:{source:d.original,start:0,end:d.original.length}
}
$('revise-selection').addEventListener('click',()=>{
  const d=active(),range=selectOriginal(d)
  if(!range){toast('Select a paragraph or complete sentences in the original draft first.');return}
  passageSelections.set(d.id,{source:d.original,...range});goTool('paraphrase',true);renderAI()
})
$('whole-draft').addEventListener('click',()=>{passageSelections.delete(active().id);renderAI()})
function renderAI(){
  const d=active();if(!d)return
  const ai=session?.ai||{}
  $('ai-status-text').textContent=ai.message|| (ai.available?'AI service configured. Only the requested text and selected sample are sent.':'AI rewriting is not configured. Antonio Checks and manual comparisons are available.')
  const selected=selectedPassage(d),source=d.original.slice(selected.start,selected.end)
  const portion=selected.start!==0||selected.end!==d.original.length
  $('passage-summary').textContent=(portion?'Selected passage':'Whole draft')+' · '+source.length.toLocaleString()+' characters'
  $('passage-preview').textContent=portion?source:''
  setHidden('passage-preview',!portion);$('whole-draft').disabled=!portion
  const profile=d.options.tone==='sample'?workspace.profiles.find(p=>p.id===d.options.profileId):null
  const preflight=localSite?preflightPassage(source,d.options,profile,LOCAL_LIMITS):(!source.trim()?'Add original text.':'')
  $('preflight-status').textContent=preflight|| (d.options.amount===0?'0% retains the original exactly.':'Passage length and settings are eligible. Model availability may vary.')
  $('preflight-status').classList.toggle('error',!!preflight)
  $('generate').textContent=request?'Working…':d.options.amount===0?'Keep original (0%)':localSite&&ai.setup?'Set up AI & generate':'Generate revision'
  $('generate').disabled=!!request||!!preflight||(d.options.amount!==0&&(storagePaused||!ai.available||(localSite&&(!localAI||localStatusPending))))
  setHidden('recheck-ai',!localSite);$('recheck-ai').disabled=!!request||localStatusPending
  setHidden('cancel',!request);setHidden('review-busy',!request);$('manual-open').disabled=!!request;$('compare-manual').disabled=!!request
}
$('generate').addEventListener('click',async()=>{
  const d=active();if(!d.original.trim()){requestStatus('Add original text first.',true);return}
  if(request)return
  const options={...d.options};const profile=options.tone==='sample'?workspace.profiles.find(p=>p.id===options.profileId):null
  const passage=selectedPassage(d),source=d.original.slice(passage.start,passage.end)
  const preflight=localSite?preflightPassage(source,options,profile,LOCAL_LIMITS):''
  if(preflight){requestStatus(preflight,true);return}
  if(!historyCapacity(d))return
  if(options.amount===0){
    update(withProposal(d,d.original,'ai',{scope:{start:passage.start,end:passage.end,revisionEnd:passage.end},rewriteAmount:{target:0,actual:0,status:'unchanged'},semantic:{status:'not-needed',note:'The text is unchanged.'},warnings:[]}));decisionUndo=[];cleanView=false;changeLimit=40;renderRevision();proposalReady('0% — original retained exactly.');return
  }
  if(!session?.ai?.available||(localSite&&(!localAI||localStatusPending))){requestStatus('AI rewriting is unavailable right now. You can still compare your own revision.',true);return}
  if(!saveTask)saveNow();if(dirty){requestStatus('Save your workspace or export a backup before starting an AI request. Resolve any storage conflict in History.',true);return}
  const controller=new AbortController()
  request={controller,id:d.id,draft:d,source,passage,proposal:d.proposal,updatedAt:d.updatedAt,epoch:userEpoch,userId:session.user.id};const ticket=request
  renderAI();requestStatus(localSite&&session.ai.setup?'Preparing the browser’s on-device AI. This may require a model download. You may cancel at any time.':'Generating and checking your revision…')
  const timeout=setTimeout(()=>controller.abort('timeout'),localSite&&session.ai.setup?600000:180000)
  try{
    const body={source,mode:options.mode,rewriteAmount:options.amount,tone:options.tone==='sample'&&!profile?'clear':options.tone,sample:profile?.text||'',purpose:options.purpose,preserveTerms:options.preserveTerms}
    if(session.mode==='hosted'){
      const latest=await api('/api/session',{signal:controller.signal})
      if(ticket.epoch!==userEpoch||request!==ticket)return
      if(!latest.authenticated||latest.user?.id!==ticket.userId){invalidateTab('Your private session has changed or expired. Sign in again to use AI.');return}
    }
    // Call browser model setup directly within the user's click; do not await
    // a network request or another UI step before this user-initiated call.
    const data=localSite?await localAI.rewriteLocally(body,{signal:controller.signal,onProgress:message=>{
      if(request===ticket&&!controller.signal.aborted&&typeof message==='string')requestStatus(message)
    }}):await api('/api/rewrite',{method:'POST',headers:{'Content-Type':'application/json','X-WrittenTrail-User':ticket.userId},body:JSON.stringify(body),signal:controller.signal})
    if(ticket.epoch!==userEpoch||request!==ticket)return
    controller.signal.throwIfAborted()
    if(typeof data.text!=='string'||data.text.length>MAX_TEXT||!data.text.trim())throw Error('The service returned an invalid revision. Your draft was kept.')
    if(data.semantic?.status!=='checked'&&!(data.semantic?.status==='not-needed'&&data.text===ticket.source))throw Error('The proposed revision did not include a completed meaning check. Your draft was kept.')
    const current=workspace?.drafts.find(x=>x.id===ticket.id)
    if(!current||current!==ticket.draft){
      requestStatus('The draft changed while the request was running. No result was applied.',true);return
    }
    const assembled=applyPassage(current.original,ticket.passage,data.text,MAX_TEXT)
    update(withProposal(current,assembled.text,'ai',{...data,scope:assembled.scope}))
    if(active().id===current.id){decisionUndo=[];cleanView=false;changeLimit=40;renderRevision();proposalReady('Revision ready for your review. The original is unchanged.')}
    else toast('A revision is ready in '+current.title+'.')
  }catch(e){
    if(ticket.epoch!==userEpoch||request!==ticket)return
    if(controller.signal.aborted)requestStatus(controller.signal.reason==='timeout'?'The request timed out. Your draft is unchanged.':'Request cancelled. Your draft is unchanged.',true)
    else requestStatus(e.message+' Your original is unchanged.',true)
  }finally{clearTimeout(timeout);if(request===ticket){request=null;if(ticket.epoch===userEpoch){renderAI();void refreshLocalAI()}}}
})
$('cancel').addEventListener('click',()=>request?.controller.abort())
$('manual-open').addEventListener('click',()=>{
  const d=active();if(!d)return
  const open=$('manual-panel').hidden;showManualPanel(open)
  if(open){$('manual-text').value=manualBuffers.get(d.id)??d.proposal??'';reviewStatus();$('manual-text').focus()}
})
$('manual-text').addEventListener('input',()=>{const d=active();if(d)manualBuffers.set(d.id,$('manual-text').value)})
$('compare-manual').addEventListener('click',()=>{
  const d=active(),value=$('manual-text').value
  if(!d.original.trim()||!value.trim()){reviewStatus('Add both the original and suggested text.',true);return}
  try{if(!historyCapacity(d))return;update(withProposal(d,value,'manual',null));manualBuffers.delete(d.id);decisionUndo=[];changeLimit=40;cleanView=false;showManualPanel();reviewStatus('Manual comparison ready. It has not been checked by an AI model.');renderRevision()}catch(e){reviewStatus(e.message,true)}
})
function diffPart(container,part){
  if(!part.edited){container.append(document.createTextNode(part.before));return}
  if(part.before)container.append(node('del','',part.before))
  if(part.after)container.append(node('ins','',part.after))
}
function choose(index,decision){
  const d=active();const next=decide(d,index,decision)
  if(next!==d){decisionUndo.push({...d.decisions});update(next);renderRevision()}
}
function bulk(decision){
  const d=active();if(comparison(d).stale)return
  decisionUndo.push({...d.decisions});update(decideAll(d,decision));renderRevision()
}
$('accept-all').addEventListener('click',()=>{if(confirm('Accept every proposed edit? Review the accepted text before copying.'))bulk('accepted')})
$('reject-all').addEventListener('click',()=>bulk('rejected'))
$('undo-decision').addEventListener('click',()=>{const prior=decisionUndo.pop();if(prior!==undefined){const d=active();update({...d,decisions:prior,updatedAt:Date.now()});renderRevision()}})
$('rebase').addEventListener('click',()=>{
  const d=active();if(!confirm('The original changed. Compare the existing proposal with the new original as a manual comparison? Earlier decisions will be reset, and a backup version is saved.'))return
  if(!historyCapacity(d))return
  update(withProposal(d,d.proposal,'manual',null));decisionUndo=[];cleanView=false;renderRevision()
})
$('view-diff').addEventListener('click',()=>{cleanView=false;renderRevision()})
$('view-clean').addEventListener('click',()=>{cleanView=true;renderRevision()})
function renderRevision(){
  const d=active();if(!d)return;renderAI()
  const exists=d.proposal!==null
  setHidden('revision-empty',exists);setHidden('revision-results',!exists)
  $('paraphrase-next-text').textContent=exists?'A proposal is saved for this draft. Open Color Review to inspect it before using it.':'Color Review also works without AI. Compare your own suggested edits at any time.'
  if(!exists)return
  const r=comparison(d);setHidden('stale-notice',!r.stale)
  const meta=$('review-meta');meta.replaceChildren()
  if(r.needsFreshReview)meta.append(node('p','notice amber','Earlier review decisions are incompatible with the current comparison and were reset. Your original and proposal remain intact. Review again before using the result.'))
  const amount=d.review?.rewriteAmount
  const scope=d.review?.scope
  const originalMetric=scope?d.basis.slice(scope.start,scope.end):d.basis
  const proposalMetric=scope?d.proposal.slice(scope.start,scope.revisionEnd):d.proposal
  if(!metricCache||metricCache.basis!==originalMetric||metricCache.proposal!==proposalMetric)metricCache={basis:originalMetric,proposal:proposalMetric,percent:rewriteChangePercent(originalMetric,proposalMetric)}
  const actual=metricCache.percent
  const formatted=value=>value===null?'not measured (use shorter passages)':value+'%'
  const p=node('p');p.append(node('strong','',d.proposalKind==='ai'?(amount?.target===0&&d.proposal===d.basis?'Original retained (no AI)':'AI-assisted proposal'):'Manual comparison'),document.createTextNode(amount?(' · Target '+amount.target+'% · Measured '+formatted(actual)+(scope?' (passage)':'')):(' · Measured wording change '+formatted(actual))));meta.append(p)
  if(actual===0&&originalMetric!==proposalMetric)meta.append(node('p','','0% word change does not mean identical text; review punctuation, capitalization or formatting differences.'))
  if(amount&&amount.status==='outside-target')meta.append(node('p','', 'Target not reached. Meaning and protected details take priority.'))
  if(d.proposalKind==='ai'&&r.count>0)meta.append(node('p','', 'Dependent generated edits are reviewed together to prevent inconsistent combinations.'))
  if(!r.stale){
    const acceptedMetric=r.final===d.proposal?actual:r.final===d.basis?0:scope?null:rewriteChangePercent(d.basis,r.final)
    meta.append(node('p','metric-result','Accepted wording change'+(scope?' (passage)':'')+': '+formatted(acceptedMetric)))
  }
  if(d.proposalKind==='ai'){meta.append(node('p','',d.review?.semantic?.status==='checked'?'Meaning comparison completed; verify the proposed wording yourself.':d.proposal===d.basis?'The text is unchanged.':'Earlier verification is unavailable or no longer compatible. Re-review the proposed wording yourself.'));if(d.review?.semantic?.note&&d.review.semantic.note!=='The text is unchanged.')meta.append(node('p','',d.review.semantic.note))}
  for(const warning of d.review?.warnings??[])meta.append(node('p','',warning))
  if(!r.stale){
    const currentText=r.pending?d.proposal:r.final,terms=d.options.preserveTerms
    // Review earlier AI proposals with the current local guards too. A receipt
    // from an older release or a model verdict cannot override new warnings.
    const scoped=scope&&currentText===d.proposal
    const basis=scoped?originalMetric:d.basis,inspected=scoped?proposalMetric:currentText
    if(!manualGuardCache||manualGuardCache.basis!==basis||manualGuardCache.inspected!==inspected||manualGuardCache.terms!==terms){
      manualGuardCache={basis,inspected,terms,warnings:inspected===basis?[]:checkFidelity(basis,inspected,terms)}
    }
    const warnings=manualGuardCache.warnings
    if(warnings.length){
      const details=node('details','criterion manual-warning')
      const heading=node('summary','', 'Details to double-check ('+warnings.length+'; may be intentional)')
      details.append(heading)
      const body=node('div','criterion-body');body.append(node('p','',r.pending?'Potential differences in the proposed text. These are limited checks, not a meaning verdict.':'Potential differences in the accepted text. These are limited checks, not a meaning verdict.'))
      for(const warning of warnings.slice(0,20))body.append(node('p','',warning))
      if(warnings.length>20)body.append(node('p','','Additional details require shorter passages.'))
      details.append(body);meta.append(details)
    }
  }
  $('review-count').textContent=r.count?r.accepted+' accepted · '+r.pending+' pending':'No edits'
  $('view-diff').classList.toggle('active',!cleanView);$('view-clean').classList.toggle('active',cleanView);$('view-diff').setAttribute('aria-pressed',String(!cleanView));$('view-clean').setAttribute('aria-pressed',String(cleanView))
  const output=$('diff-output');output.replaceChildren()
  if(cleanView){output.textContent=r.final}
  else for(const g of r.groups){
    if(!g.edited){output.append(document.createTextNode(g.before));continue}
    const span=node('span',g.decision==='pending'?'':g.decision+'-change');span.dataset.group=String(g.index)
    for(const part of (g.parts||[g]))diffPart(span,part)
    output.append(span)
  }
  $('accept-all').disabled=r.stale||!r.count;$('reject-all').disabled=r.stale||!r.count;$('undo-decision').disabled=r.stale||!decisionUndo.length
  const list=$('change-list');list.replaceChildren()
  const edits=r.groups.filter(g=>g.edited)
  edits.slice(0,changeLimit).forEach((g,i)=>{
    const card=node('div','change-card');const head=node('div','change-card-head')
    head.append(btn('Change '+(i+1),()=>{cleanView=false;renderRevision();const selected=output.querySelector('[data-group="'+g.index+'"]');selected?.classList.add('selected-change');selected?.scrollIntoView({block:'nearest'})},'text-button'),node('span','badge '+(g.decision==='accepted'?'clear':g.decision==='pending'?'partial':''),g.decision==='pending'?'Needs review':g.decision));card.append(head)
    const text=node('div','change-card-text')
    if(g.before)text.append(node('del','',g.before))
    if(g.after)text.append(node('ins','',g.after))
    card.append(text)
    const actions=node('div','page-actions')
    const a=btn('Accept',()=>choose(g.index,'accepted'),'button small secondary');const b=btn('Reject',()=>choose(g.index,'rejected'),'button small tertiary');const c=btn('Reset',()=>choose(g.index,'pending'),'button small tertiary')
    a.disabled=r.stale||g.decision==='accepted';b.disabled=r.stale||g.decision==='rejected';c.disabled=r.stale||g.decision==='pending';actions.append(a,b,c);card.append(actions);list.append(card)
  })
  if(edits.length>changeLimit)list.append(btn('Show '+Math.min(40,edits.length-changeLimit)+' more changes',()=>{changeLimit+=40;renderRevision()}))
  $('final-note').textContent=r.stale?'Review this proposal against the current original first.':r.pending?r.pending+' changes still require your decision. Accepted text currently retains unreviewed original wording.':'All changes have been reviewed. The accepted text is ready to copy or download.'
  const readyToExport=!r.stale&&r.pending===0
  $('copy-final').disabled=!readyToExport;$('download-final').disabled=!readyToExport
}
$('copy-final').addEventListener('click',()=>{const d=active();if(allReviewed(d))copyText(comparison(d).final)})
$('download-final').addEventListener('click',()=>{const d=active();if(allReviewed(d))download(comparison(d).final,(d.title.replace(/[^a-z0-9_-]+/gi,'-')||'draft')+'-final.txt')})
function listItem(title,caption,actions=[]){const el=node('div','list-item');const left=node('div');left.append(node('strong','',title),node('p','',caption));const right=node('div','page-actions');right.append(...actions);el.append(left,right);return el}
function renderHistory(){
  if(!workspace)return
  const d=active();$('history-drafts').replaceChildren(...workspace.drafts.map(item=>listItem(item.title,wordCount(item.original)+' words · '+fmtDate(item.updatedAt),[
    btn(item.id===d.id?'Current':'Open',()=>{switchDraft(item.id);goPage('history')}),
    btn('Export draft',()=>backupDownload(workspace,item.id),'button small tertiary'),
    btn('Remove',()=>{if(!confirm('Remove this draft from this browser? Export a backup first if you need it.'+(hasUnsentManual(item.id)?' Uncompared manual text will also be discarded; compare or copy it first.':'')))return;workspace=removeDraft(workspace,item.id);manualBuffers.delete(item.id);checkRun=null;decisionUndo=[];scheduleSave();renderWorkspace();renderHistory()},'button small tertiary')
  ])))
  $('history-for').textContent=d.title+' · '+d.history.length+' saved versions · limit '+MAX_HISTORY
  $('history-list').replaceChildren(...d.history.map(h=>listItem(h.label,fmtDate(h.at)+' · '+wordCount(h.original)+' words'+(h.reviewNeedsFreshReview?' · review again after restoring':''),[
    btn('Restore',()=>{if(confirm('Restore this version? Your current version will be saved first.')&&historyCapacity(d)){update(restoreVersion(d,h.id));passageSelections.delete(d.id);contextChoices.delete(d.id);checkRun=null;decisionUndo=[];renderWorkspace();renderHistory();savedNotice('Version restored')}}),
    btn('Download',()=>download(h.original,'draft-version.txt'),'button small tertiary')
  ])))
  if(!d.history.length)$('history-list').append(node('p','muted','No saved versions yet. Save a version before a major change.'))
  const recovery=$('recovery-list');recovery.replaceChildren()
  if(legacyRaw)recovery.append(listItem('Pre-update browser record','Exact record from before the review engine update. Keep it privately if needed; standard import intentionally requires fresh review decisions.',[btn('Download pre-update record',()=>download(legacyRaw,'WrittenTrail-pre-update-record.json','application/json'))]))
  try{for(const record of storage?unreadableWorkspaceRecords(storage,key):[]){
    recovery.append(listItem(record.primary?'Damaged browser record':'Damaged recovery copy','Preserve this raw saved record for recovery. It is not a normal workspace backup.',[btn('Download raw record',()=>download(record.raw,'WrittenTrail-recovery-record.json','application/json'))]))
  }}catch{}
  if(conflict){
    recovery.append(listItem(damagedStorage?'Damaged workspace — restore a backup':storagePaused?'Storage cleared — reload workspace':'Reload shared workspace',damagedStorage?'Download the damaged record and use Restore workspace with a valid backup. Your open draft is not saved until recovery completes.':storagePaused?'Autosave is paused. Export your open work first, then reload.':'Export this tab’s copy first to reload the other saved workspace.',[btn('Export this copy',()=>backupDownload()),btn('Reload',()=>{
      if(hasUnsentManual()||hasUnsentProfile()){toast('Compare or clear unsent suggestions and save or cancel writing-profile edits before reloading.');return}
      if(!confirm('After exporting this tab’s copy, reload the shared workspace?'))return
      request?.controller.abort();request=null;userEpoch++;saveTask=null;loadForUser(session.user);renderWorkspace();renderSettings();renderHistory()
    })]))
  }
  try{
    for(const journal of storage?recoveryKeys(storage,key):[]){
      recovery.append(listItem(journal.stamp===stamp?'Matching recovery copy':'Recovered browser copy',fmtDate(journal.at)+(journal.stamp===stamp?' · matches the current saved workspace':''),[btn('Download backup',()=>backupDownload(journal.workspace)),btn('Remove copy',()=>{if(confirm('Remove this recovery copy? Export it first if needed and close other WrittenTrail tabs before removing recovery records.')){storage.removeItem(journal.key);renderHistory()}},'button small tertiary')]))
    }
  }catch{recovery.append(node('p','muted','Recovery records could not be read.'))}
}
$('recover-button').addEventListener('click',()=>goPage('history'))
// Clipboard backup operations are explicitly requested by a user. Never read
// the clipboard, and never count an unresolved or stale copy as protection.
function clearBackupPaste(close=false){
  $('backup-text-input').value=''
  if(close)$('backup-text-panel').open=false
}
function cancelRestore(message=''){
  backupReadId++;backupCopyGeneration++;pendingRestore=null
  renderRestorePreview()
  if(message)toast(message)
}
function renderRestorePreview(){
  const p=pendingRestore
  $('backup-text-copy').disabled=!!backupCopyJob
  setHidden('restore-preview',!p)
  if(!p){$('restore-commit').disabled=true;return}
  const copying=backupCopyJob?.restore===p
  $('restore-title').textContent='Restore '+p.next.drafts.length+' draft(s) from '+p.name
  $('restore-summary').textContent='This replaces the open workspace, including current drafts, versions, writing profiles and settings. Imported AI proposals and incompatible decisions need fresh manual review.'
  setHidden('restore-export-raw',p.damagedRaw===null);setHidden('restore-copy-raw',p.damagedRaw===null)
  // An anchor click requests a download, but cannot verify that the browser
  // saved it. Always keep protective downloads retryable until committing.
  $('restore-export-open').disabled=p.committing
  $('restore-export-raw').disabled=p.committing
  $('restore-copy-open').disabled=p.committing||!!backupCopyJob
  $('restore-copy-raw').disabled=p.committing||!!backupCopyJob
  $('restore-export-open').textContent=p.openDownloadRequested?'Download current workspace again':'Download current workspace'
  $('restore-export-raw').textContent=p.rawDownloadRequested?'Download damaged record again':'Download damaged record'
  $('restore-copy-open').textContent=p.openCopied?'Copy current workspace backup again':'Copy current workspace backup'
  $('restore-copy-raw').textContent=p.rawCopied?'Copy damaged record again':'Copy damaged record'
  $('restore-cancel').disabled=p.committing
  const ready=p.exportedWorkspace===workspace&&(p.damagedRaw===null||p.rawProtection)
  $('restore-commit').disabled=!ready||p.committing||copying
  $('restore-status').textContent=p.committing?'Saving the validated backup…':copying?'Copying backup text…':ready?('Workspace: '+(p.openProtection==='copied'?'text copied.':'download requested.')+(p.damagedRaw!==null?' Damaged record: '+(p.rawProtection==='copied'?'text copied.':'download requested.'):'')+' Verify every downloaded file and save any copied backup text privately. Copying alone does not save a file. Download or copy again if needed. Your current work has not been replaced.'):p.damagedRaw!==null?'Protect both the current workspace and damaged browser record. Download or copy each and save it privately before restoring.':'Download the current workspace or copy its backup text, then save it privately before restoring.'
}
function beginBackup(mode){
  cancelRestore();clearBackupPaste();backupMode=mode;$('backup-file').click()
}
$('import-backup').addEventListener('click',()=>beginBackup('copies'))
$('restore-backup').addEventListener('click',()=>beginBackup('restore'))
$('restore-cancel').addEventListener('click',()=>cancelRestore())
$('restore-export-open').addEventListener('click',()=>{
  const p=pendingRestore
  if(!p||p.committing)return
  if(backupDownload(workspace)){p.exportedWorkspace=workspace;p.openDownloadRequested=true;p.openProtection='download-requested';renderRestorePreview()}
})
$('restore-export-raw').addEventListener('click',()=>{
  const p=pendingRestore
  if(!p||p.committing||p.damagedRaw===null)return
  try{download(p.damagedRaw,'WrittenTrail-recovery-record.json','application/json');p.rawDownloadRequested=true;p.rawProtection='download-requested';renderRestorePreview();toast('Damaged record download requested — verify the file in your browser downloads.')}
  catch(e){toast('Damaged record could not be exported. '+e.message)}
})
async function copyBackupText(kind='workspace'){
  if(backupCopyJob||!workspace||currentPage!=='history')return
  if(kind==='workspace'&&!confirmBackupExcludesUnsent(workspace))return
  const p=kind==='workspace'?null:pendingRestore
  if(kind!=='workspace'&&(!p||p.committing||(kind==='raw'&&p.damagedRaw===null)))return
  const captured=workspace,epoch=userEpoch,generation=backupCopyGeneration
  let text
  try{text=kind==='raw'?p.damagedRaw:serializeWorkspaceBackup(captured)}
  catch(e){toast('Backup could not be copied. '+e.message);return}
  const job={restore:p}
  backupCopyJob=job;renderRestorePreview()
  const current=()=>backupCopyJob===job&&generation===backupCopyGeneration&&epoch===userEpoch&&captured===workspace&&currentPage==='history'&&(!p||pendingRestore===p)
  let copied=false
  try{
    try{await navigator.clipboard.writeText(text);copied=true}
    catch{
      // A rejected permission prompt can finish after the user leaves.
      // In that case do not launch a second clipboard operation.
      if(current()){
        const field=document.createElement('textarea');field.value=text;field.className='clipboard-fallback';field.setAttribute('aria-label','Copy backup text');document.body.append(field)
        try{field.select();copied=document.execCommand('copy')===true}catch{}finally{field.value='';field.remove()}
      }
    }
    if(!current())return
    if(!copied){toast('Backup text could not be copied. Try downloading instead.');return}
    if(kind==='open'){p.exportedWorkspace=captured;p.openCopied=true;p.openProtection='copied'}
    if(kind==='raw'){p.rawCopied=true;p.rawProtection='copied'}
    toast('Backup text copied — save it privately. Copying alone does not save a file.')
  }finally{
    if(backupCopyJob===job){backupCopyJob=null;renderRestorePreview()}
  }
}
$('backup-text-copy').addEventListener('click',()=>copyBackupText())
$('restore-copy-open').addEventListener('click',()=>copyBackupText('open'))
$('restore-copy-raw').addEventListener('click',()=>copyBackupText('raw'))
$('restore-commit').addEventListener('click',async()=>{
  const p=pendingRestore
  if(!p||p.committing||backupCopyJob?.restore===p||p.exportedWorkspace!==workspace||p.epoch!==userEpoch||(p.damagedRaw!==null&&!p.rawProtection))return
  if(storagePaused||!storage||!key||(conflict&&p.damagedRaw===null)){cancelRestore('Resolve the storage problem in History before restoring. Your open work is unchanged.');return}
  if(!confirm('Have you verified every requested download and saved every copied backup text privately as needed? Restore the selected workspace now?'))return
  p.committing=true;renderRestorePreview()
  const commit=()=>{
    if(pendingRestore!==p||p.epoch!==userEpoch||p.exportedWorkspace!==workspace||storagePaused)return
    let persisted=false
    try{
      const saved=p.damagedRaw!==null?replaceDamagedPrimary(storage,key,tabId,p.next,p.damagedRaw):saveWorkspace(storage,key,tabId,p.next,stamp,version)
      if(!saved.ok){
        if(saved.reason==='storage-cleared')pauseAfterStorageDeletion()
        else{conflict=true;dirty=true;status('Conflict — backup needed','error');alertWorkspace('The saved record changed during restoration. Your open work has not been replaced. Export it and reload before retrying.')}
        cancelRestore();renderHistory();toast('Restore did not save; the open workspace is unchanged.');return
      }
      // Replace the in-memory document only after the new shared record has
      // been written and checked. Pending requests cannot target the new drafts.
      request?.controller.abort();request=null;userEpoch++;saveTask=null
      workspace=p.next;stamp=saved.stamp;version=saved.version;dirty=false;conflict=false;damagedStorage=false;storagePaused=false;persisted=true
      checkRun=null;decisionUndo=[];passageSelections.clear();contextChoices.clear();manualBuffers.clear();legacyRaw=null
      cancelRestore();status(offline?'Saved in preview':'Saved locally');refreshRecoveryNotice()
      applyAppearance();renderWorkspace();renderHistory();renderSettings();savedNotice('Workspace restored; re-review imported proposals')
    }catch(e){
      // Do not report that nothing was changed if only the post-save UI failed.
      cancelRestore()
      if(persisted){alertWorkspace('The backup was restored and saved, but the interface could not refresh. Reload to view the saved workspace.');toast('Restore saved. Reload to refresh.');return}
      alertWorkspace('The backup could not be saved. Your open workspace is unchanged. Export it before clearing storage.');renderHistory();toast('Restore failed. '+e.message)
    }
  }
  try{
    if(navigator.locks?.request)await navigator.locks.request(key,{mode:'exclusive'},commit)
    else commit()
  }catch(e){if(pendingRestore===p){cancelRestore();toast('Restore failed. Browser storage lock unavailable. Your open work is unchanged.')}}
})
function prepareBackup(parsed,mode,name){
  const valid=validateImportedWorkspace(parsed)
  if(mode==='restore'){
    if(!storage||!key||storagePaused||(conflict&&!damagedStorage))throw Error('Resolve the browser storage problem in History before restoring. Your open work is unchanged.')
    if(hasUnsentManual()||hasUnsentProfile())throw Error('Compare or clear unsent manual suggestions and save or cancel writing-profile edits before restoring so your backup is complete.')
    let damagedRaw=null
    if(damagedStorage){
      const record=unreadableWorkspaceRecords(storage,key).find(r=>r.primary)
      if(!record)throw Error('The damaged record changed. Reload the saved workspace before restoring.')
      damagedRaw=record.raw
    }
    pendingRestore={next:restoreBackup(parsed),name,epoch:userEpoch,exportedWorkspace:null,damagedRaw,openProtection:null,rawProtection:null,openDownloadRequested:false,rawDownloadRequested:false,openCopied:false,rawCopied:false,committing:false}
    clearBackupPaste();renderRestorePreview();$('restore-preview').scrollIntoView({block:'nearest'});return
  }
  const next=mergeBackup(workspace,parsed)
  if(!confirm('Import '+valid.drafts.length+' draft(s) from this trusted backup as separate drafts? Your current work is not overwritten. Imported AI proposals and incompatible comparison decisions require fresh manual review.'))return
  clearBackupPaste();workspace=next;checkRun=null;decisionUndo=[];passageSelections.clear();contextChoices.clear();scheduleSave();applyAppearance();renderWorkspace();renderHistory();renderSettings();savedNotice('Backup imported as copies; re-review imported proposals')
}
$('backup-file').addEventListener('change',async()=>{
  const file=$('backup-file').files?.[0],epoch=userEpoch,mode=backupMode,readId=++backupReadId,previous=workspace;$('backup-file').value='';if(!file)return
  try{
    if(file.size>MAX_BACKUP_BYTES)throw Error('This backup exceeds the 32 MiB import limit. Use separate draft backup files.')
    const parsed=JSON.parse(await file.text())
    if(epoch!==userEpoch||readId!==backupReadId||!workspace||workspace!==previous||currentPage!=='history')return
    prepareBackup(parsed,mode,file.name||'backup')
  }catch(e){if(epoch===userEpoch&&readId===backupReadId)toast('Import failed. '+e.message)}
})
function preparePastedBackup(mode){
  if(currentPage!=='history'||!workspace)return
  const text=$('backup-text-input').value
  cancelRestore()
  try{
    if(!text.trim())throw Error('Paste a complete backup first.')
    if(text.length>MAX_BACKUP_BYTES||new TextEncoder().encode(text).byteLength>MAX_BACKUP_BYTES)throw Error('This backup exceeds the 32 MiB import limit. Use separate draft backup files.')
    prepareBackup(JSON.parse(text),mode,'pasted backup text')
  }catch(e){toast('Import failed. '+e.message)}
}
$('backup-text-import').addEventListener('click',()=>preparePastedBackup('copies'))
$('backup-text-restore').addEventListener('click',()=>preparePastedBackup('restore'))
$('backup-text-clear').addEventListener('click',()=>{cancelRestore();clearBackupPaste()})
$('backup-text-input').addEventListener('input',()=>{if(pendingRestore)cancelRestore();else backupReadId++})
function applyAppearance(){
  const pref=workspace?.settings.theme||'system'
  document.documentElement.dataset.theme=pref==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref
  const size=workspace?.settings.readingSize||'normal'
  document.documentElement.style.setProperty('--reading',size==='large'?'19px':size==='compact'?'14px':'16px')
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',applyAppearance)
for(const [id,name] of [['theme','theme'],['reading-size','readingSize']])$(id).addEventListener('change',()=>{workspace={...workspace,settings:{...workspace.settings,[name]:$(id).value}};applyAppearance();scheduleSave()})
function resetProfileForm(){$('profile-edit-id').value='';$('profile-name').value='';$('profile-text').value=''}
function renderSettings(){
  if(!workspace)return
  $('theme').value=workspace.settings.theme;$('reading-size').value=workspace.settings.readingSize
  const list=$('profile-list');list.replaceChildren(...workspace.profiles.map(p=>listItem(p.name,wordCount(p.text)+' words · local sample',[
    btn('Edit',()=>{$('profile-edit-id').value=p.id;$('profile-name').value=p.name;$('profile-text').value=p.text;$('profile-name').focus()}),
    btn('Delete',()=>{if(confirm('Delete this writing sample?')){workspace={...workspace,profiles:workspace.profiles.filter(x=>x.id!==p.id),drafts:workspace.drafts.map(d=>d.options.profileId===p.id?{...d,options:{...d.options,profileId:''}}:d)};scheduleSave();resetProfileForm();renderSettings();renderOptions()}},'button small tertiary')
  ])))
  if(!workspace.profiles.length)list.append(node('p','muted','No profiles yet. Add your own writing sample when you want a personal style.'))
  $('privacy-summary').textContent=(session?.mode==='site'?'Drafts and writing samples are saved unencrypted in this browser profile only, not synced to the website or shared with other visitors. Anyone using the same browser profile may see them. Export a backup before changing devices or clearing browser data. When available, rewriting uses your browser’s on-device AI; it may need to download its model. ':session?.mode==='hosted'?'Your invitation controls access, but saved documents and samples live unencrypted in this browser, not in cloud storage. On a shared device, remove local browser data after exporting your backup. ':session?.mode==='preview'?'Offline preview. AI requests are disabled. Your browser may restrict storage for local files. ':'Local-only workspace. Your data is stored in this browser. ')+(session?.ai?.message||'AI is not configured.')
}
$('profile-cancel').addEventListener('click',resetProfileForm)
$('profile-form').addEventListener('submit',e=>{
  e.preventDefault()
  const name=$('profile-name').value.trim(),text=$('profile-text').value,id=$('profile-edit-id').value
  if(!name||!text.trim()||name.length>100||text.length>24000){toast('Enter a valid profile name and sample.');return}
  if(!id&&workspace.profiles.length>=8){toast('A maximum of eight writing profiles is supported.');return}
  const profile={id:id||uid(),name,text}
  workspace={...workspace,profiles:id?workspace.profiles.map(p=>p.id===id?profile:p):[...workspace.profiles,profile]}
  scheduleSave();resetProfileForm();renderSettings();renderOptions();savedNotice('Writing profile updated')
})
connect()
