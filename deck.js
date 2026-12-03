(()=>{
const SOURCE_STORE='deckSources';
const FRAME_STORE='deckFrames';
const META_STORE='deckMeta';
const REPLAY_STORE='deckReplays';
const MAX_FRAMES=1500;
const MAX_BYTES=650*1024*1024;
const REPLAY_EDGE=420;
const REPLAY_FRAME_COUNT=12;
const REPLAY_QUALITY=.70;
const REPLAY_SECONDS=3.0;
const EARLY_REPLAY_SECONDS=2.5;
const deckCard=document.getElementById('deckCard');
const deckStatus=document.getElementById('deckStatus');
const deckProcessingSummary=document.getElementById('deckProcessingSummary');
const deckPicker=document.getElementById('deckPicker');
const deckNotice=document.getElementById('deckNotice');
const deckGlobalNotice=document.getElementById('deckGlobalNotice');
if(deckNotice&&deckGlobalNotice){
  const mirrorNotice=()=>{
    if(deckGlobalNotice.textContent!==deckNotice.textContent)deckGlobalNotice.textContent=deckNotice.textContent;
    deckGlobalNotice.classList.toggle('ok',deckNotice.classList.contains('ok'));
    deckGlobalNotice.classList.toggle('warn',deckNotice.classList.contains('warn'));
  };
  new MutationObserver(mirrorNotice).observe(deckNotice,{attributes:true,attributeFilter:['class'],childList:true,characterData:true,subtree:true});
  mirrorNotice();
}
const deckDrawBtn=document.getElementById('deckDrawBtn');
const deckAddBtn=document.getElementById('deckAddBtn');
const deckManageBtn=document.getElementById('deckManageBtn');
const deckManage=document.getElementById('deckManage');
const deckSources=document.getElementById('deckSources');
const deckStorage=document.getElementById('deckStorage');
const appStorageBreakdown=document.getElementById('appStorageBreakdown');
const browserStorageDetails=document.getElementById('browserStorageDetails');
const deckBackupBtn=document.getElementById('deckBackupBtn');
const deckRestoreBtn=document.getElementById('deckRestoreBtn');
const deckRestoreInput=document.getElementById('deckRestoreInput');
const deckClearBtn=document.getElementById('deckClearBtn');
const deckSearch=document.getElementById('deckSearch');
const deckSort=document.getElementById('deckSort');
const deckSelectionStatus=document.getElementById('deckSelectionStatus');
const deckSelectAllBtn=document.getElementById('deckSelectAllBtn');
const deckClearSelectionBtn=document.getElementById('deckClearSelectionBtn');
const deckLibraryManageBtn=document.getElementById('deckLibraryManageBtn');
const deckLibraryManageNote=document.getElementById('deckLibraryManageNote');
const homeSavedVideoCount=document.getElementById('homeSavedVideoCount');
if(!deckCard||!deckDrawBtn||!deckPicker)return;

let processing=false;
let deckStartInProgress=false;
const liveDeckCreations=new WeakSet();
let libraryManageMode=false;
const selectedSourceIds=new Set();
const thumbnailJobs=new Map();
const thumbnailTargets=new WeakMap();
const thumbnailObserver=typeof IntersectionObserver!=='undefined'
  ? new IntersectionObserver(entries=>{
      for(const entry of entries){
        if(!entry.target.isConnected){thumbnailObserver.unobserve(entry.target);continue;}
        if(!entry.isIntersecting)continue;
        const src=thumbnailTargets.get(entry.target);
        thumbnailObserver.unobserve(entry.target);
        if(src)ensureSourceThumbnail(src,entry.target);
      }
    },{rootMargin:'320px 0px'})
  : null;
let selectionLoaded=false,selectionLoadPromise=null;
let deckRenderGeneration=0;
let lastDeckSources=[];
let backgroundQueue=Promise.resolve();
const queuedSourceJobs=new Map();
// Keep user-picked source videos in this tab until the next roulette batch.
const liveReplaySourceFiles=new Map();
const opfsWriteJobs=new Map();
const OPFS_PREFIX='memory-moments-source-';
let analysisResumeQueue=Promise.resolve();
const analysisResumeSourceIds=new Set();
let analysisResumeScanning=false,analysisResumeRescan=false;
let backgroundResumePromise=null,deckJobEpoch=0,analysisRetryTimer=null,analysisRetryAt=Infinity;
let deckClearInProgress=false;
const sourceJobVersions=new Map(),sourceFileLocks=new Map(),analysisLocalBlocked=new Map();
const sourceJobVersion=id=>sourceJobVersions.get(id)||0;
function invalidateSourceJobs(id){
  sourceJobVersions.set(id,sourceJobVersion(id)+1);
  liveReplaySourceFiles.delete(id);
  analysisLocalBlocked.delete(id);
}
function deckJobError(kind,message){const e=new Error(message);e.deckFailureKind=kind;return e;}
function checkSourceJob(id,version,epoch=deckJobEpoch){
  if(epoch!==deckJobEpoch||(id&&version!==sourceJobVersion(id)))
    throw deckJobError('cancelled','動画の処理は削除操作により中止されました');
}
async function withSourceFileLock(id,operation){
  const previous=sourceFileLocks.get(id)||Promise.resolve();
  const next=previous.catch(()=>{}).then(()=>navigator.locks?.request
    ?navigator.locks.request('memory-moments-source-v1:'+id,operation):operation());
  sourceFileLocks.set(id,next);
  try{return await next;}finally{if(sourceFileLocks.get(id)===next)sourceFileLocks.delete(id);}
}
function sourceRecord(id){return storeValue(SOURCE_STORE,id);}
// Restore can reuse an ID after deletion while another tab still has old work.
function sourceMatches(record,incarnation){
  return !!record&&(incarnation===undefined||(record.sourceIncarnation??null)===incarnation);
}
function validDeckImage(data){return typeof data==='string'&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]/i.test(data);}

async function getAll(store){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readonly');
    const r=tx.objectStore(store).getAll();
    r.onsuccess=()=>res(r.result||[]);
    r.onerror=()=>rej(r.error);
  });
}
async function metaGet(key){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction(META_STORE,'readonly');
    const r=tx.objectStore(META_STORE).get(key);
    r.onsuccess=()=>res(r.result?.value??null);
    r.onerror=()=>rej(r.error);
  });
}
async function metaPut(key,value){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction(META_STORE,'readwrite');
    tx.objectStore(META_STORE).put({key,value,updatedAt:Date.now()});
    tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
  });
}
function hashString(s){
  let h=2166136261;
  for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}
  return (h>>>0).toString(36);
}
function approxDataUrlBytes(s){
  if(!s)return 0;
  const comma=s.indexOf(',');
  return Math.ceil((s.length-(comma>=0?comma+1:0))*0.75);
}
function sourceMomentDate(src){
  // Prefer the video's file timestamp so the library behaves more like a photo app.
  // Browsers do not reliably expose the original camera/container capture timestamp,
  // so addedAt remains the fallback for files whose lastModified is unavailable.
  for(const time of [src?.lastModified,src?.addedAt]){
    const timestamp=Number(time);
    const date=new Date(timestamp);
    if(timestamp>0&&Number.isFinite(date.getTime()))return date;
  }
  return new Date();
}
function sourceDisplayName(src){
  const d=sourceMomentDate(src);
  const md=(d.getMonth()+1)+'/'+d.getDate();
  const hm=d.toLocaleTimeString(window.MemoryI18n?.language||'ja-JP',{hour:'2-digit',minute:'2-digit'});
  return md+' '+hm;
}
function sourceDisplayTime(src){
  return sourceDisplayName(src);
}
function sourceSearchText(src){
  const d=sourceMomentDate(src);
  return [
    src?.fileName||'',
    sourceDisplayName(src),
    (d.getMonth()+1)+'/'+d.getDate(),
    d.getFullYear()+'/'+(d.getMonth()+1)+'/'+d.getDate(),
    sourceDisplayTime(src)
  ].join(' ').toLowerCase();
}
function sourceMonthKey(src){
  const d=sourceMomentDate(src);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
}
function sourceMonthLabel(src){
  const d=sourceMomentDate(src);
  return d.getFullYear()+'年'+(d.getMonth()+1)+'月';
}
function formatDuration(seconds){
  const s=Math.max(0,Math.round(Number(seconds)||0));
  const m=Math.floor(s/60),r=s%60;
  return m+':'+String(r).padStart(2,'0');
}
async function firstFrameForSource(sourceId){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const idx=db.transaction(FRAME_STORE,'readonly').objectStore(FRAME_STORE).index('sourceVideoId');
    const r=idx.openCursor(IDBKeyRange.only(sourceId));
    r.onsuccess=()=>res(r.result?.value||null);
    r.onerror=()=>rej(r.error);
  });
}
async function makeSourceThumbnail(dataUrl){
  if(!dataUrl)return null;
  const img=await new Promise((res,rej)=>{
    const x=new Image();x.onload=()=>res(x);x.onerror=()=>rej(new Error('thumbnail image error'));x.src=dataUrl;
  });
  const maxEdge=320;
  const scale=Math.min(1,maxEdge/Math.max(img.naturalWidth||1,img.naturalHeight||1));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(2,Math.round((img.naturalWidth||1)*scale));
  canvas.height=Math.max(2,Math.round((img.naturalHeight||1)*scale));
  const cx=canvas.getContext('2d');
  cx.drawImage(img,0,0,canvas.width,canvas.height);
  let out=canvas.toDataURL('image/webp',.68);
  if(!out.startsWith('data:image/webp'))out=canvas.toDataURL('image/jpeg',.68);
  return {dataUrl:out,size:approxDataUrlBytes(out),width:canvas.width,height:canvas.height};
}
async function ensureSourceThumbnail(src,img){
  if(src.thumbnailData){img.src=src.thumbnailData;return;}
  let job=thumbnailJobs.get(src.id);
  if(!job){
    const version=sourceJobVersion(src.id);
    job=(async()=>{
      const first=await firstFrameForSource(src.id);
      if(!first?.imageData)return null;
      const thumb=await makeSourceThumbnail(first.imageData);
      if(!thumb)return null;
      const saved=await updateSourceRecord(src.id,current=>current.thumbnailData?null:{
        thumbnailData:thumb.dataUrl,thumbnailSize:thumb.size,thumbnailWidth:thumb.width,thumbnailHeight:thumb.height,
        storageBytes:Math.max(0,(Number(current.storageBytes)||0)-(Number(current.thumbnailSize)||0))+thumb.size
      },{version,incarnation:src.sourceIncarnation??null});
      return saved?.thumbnailData||null;
    })().finally(()=>thumbnailJobs.delete(src.id));
    thumbnailJobs.set(src.id,job);
  }
  try{
    const data=await job;
    if(data&&img.isConnected)img.src=data;
  }catch(e){}
}
function loadSourceThumbnail(src,img){
  if(thumbnailObserver){
    thumbnailTargets.set(img,src);
    thumbnailObserver.observe(img);
  }else{
    ensureSourceThumbnail(src,img);
  }
}
function loadSelectedSources(){
  if(selectionLoaded)return Promise.resolve();
  if(!selectionLoadPromise)selectionLoadPromise=metaGet('selectedSourceIds').then(saved=>{
    if(selectionLoaded)return;
    selectionLoaded=true;
    selectedSourceIds.clear();
    if(Array.isArray(saved))saved.forEach(id=>selectedSourceIds.add(id));
  }).finally(()=>{selectionLoadPromise=null;});
  return selectionLoadPromise;
}
async function saveSelectedSources(){
  await metaPut('selectedSourceIds',[...selectedSourceIds]);
}
function updateSelectionStatus(sources){
  const list=Array.isArray(sources)?sources:[];
  const selected=list.filter(s=>selectedSourceIds.has(s.id));
  const n=selected.length;
  const momentCount=list.reduce((total,s)=>total+(Number(s.candidateCount)||0),0);
  if(deckStatus){
    deckStatus.textContent=list.length
      ? list.length+'本の動画から '+momentCount+'個の一瞬を保存しています。'+(n?' 現在 '+n+'本を選択中です。':' ルーレットに使う動画を選んでください。')
      : 'まだ保存した動画はありません。ホームの「新しい動画から作る」から追加してください。';
  }
  if(deckSelectionStatus){
    deckSelectionStatus.textContent=!list.length
      ? '動画がありません'
      : n===0
        ? '動画が選択されていません'
        : n===list.length
          ? 'すべての'+n+'本を選択中'
          : n+' / '+list.length+'本を選択中';
  }
  if(homeSavedVideoCount)homeSavedVideoCount.textContent=list.length?list.length+'本の保存済み動画から選ぶ':'まだ保存した動画はありません';
  deckDrawBtn.disabled=!selected.some(s=>Number(s.candidateCount)>0)||processing||deckStartInProgress;
  deckDrawBtn.textContent=n>0&&n<list.length?'🎴 選んだ'+n+'本でおみくじを引く':'🎴 選んだ動画でおみくじを引く';
}
function deckTargetCount(duration){
  const manual=frameCountEl?.value&&frameCountEl.value!=='auto'?Number(frameCountEl.value):null;
  if(Number.isFinite(manual)&&manual>0)return manual;
  if(duration<15)return 8;
  if(duration<60)return 12;
  return 15;
}
function isUsableCandidate(c){
  const a=c?.desc;
  if(!a?.length)return false;
  let sum=0,sum2=0,min=255,max=0;
  for(const v of a){sum+=v;sum2+=v*v;if(v<min)min=v;if(v>max)max=v;}
  const mean=sum/a.length;
  const variance=Math.max(0,sum2/a.length-mean*mean);
  if(mean<3||mean>252)return false;
  if(max-min<5&&variance<3)return false;
  return true;
}
function selectDiverseMoments(list,n){
  const sorted=[...list].sort((a,b)=>a.time-b.time);
  if(sorted.length<=n)return sorted;
  const chosen=[sorted[Math.floor(sorted.length/2)]];
  const remaining=sorted.filter(x=>x!==chosen[0]);
  const span=Math.max(.001,sorted[sorted.length-1].time-sorted[0].time);
  while(chosen.length<n&&remaining.length){
    let bestI=0,best=-Infinity;
    for(let i=0;i<remaining.length;i++){
      const c=remaining[i];
      let visual=Infinity,temporal=Infinity;
      for(const x of chosen){
        visual=Math.min(visual,dist(c.desc,x.desc));
        temporal=Math.min(temporal,Math.abs(c.time-x.time)/span);
      }
      const score=visual+temporal*16;
      if(score>best){best=score;bestI=i;}
    }
    chosen.push(remaining.splice(bestI,1)[0]);
  }
  return chosen.sort((a,b)=>a.time-b.time);
}
function waitUntilVisible(){
  if(!document.hidden)return Promise.resolve();
  return new Promise(resolve=>{
    const on=()=>{if(!document.hidden){document.removeEventListener('visibilitychange',on);resolve();}};
    document.addEventListener('visibilitychange',on);
  });
}
async function framesForSource(sourceId){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const idx=db.transaction(FRAME_STORE,'readonly').objectStore(FRAME_STORE).index('sourceVideoId');
    const r=idx.getAll(IDBKeyRange.only(sourceId));
    r.onsuccess=()=>res(r.result||[]);
    r.onerror=()=>rej(r.error);
  });
}
async function stats(){
  const sources=await getAll(SOURCE_STORE);
  const complete=sources.every(s=>Number.isFinite(Number(s.candidateCount))&&Number.isFinite(Number(s.storageBytes)));
  if(complete){
    return {
      sources,
      count:sources.reduce((n,s)=>n+(Number(s.candidateCount)||0),0),
      bytes:sources.reduce((n,s)=>n+(Number(s.storageBytes)||0),0)
    };
  }
  const frames=await getAll(FRAME_STORE);
  const bySource=new Map();
  let bytes=0;
  for(const fr of frames){
    const b=(fr.imageSize||approxDataUrlBytes(fr.imageData))+(fr.replaySize||0);
    bytes+=b;
    const x=bySource.get(fr.sourceVideoId)||{count:0,bytes:0};
    x.count++;x.bytes+=b;bySource.set(fr.sourceVideoId,x);
  }
  for(const src of sources){
    const x=bySource.get(src.id)||{count:0,bytes:0};
    const totalBytes=x.bytes+(Number(src.thumbnailSize)||0);
    if(src.candidateCount!==x.count||src.storageBytes!==totalBytes){
      src.candidateCount=x.count;src.storageBytes=totalBytes;
      // The legacy count fallback is a read only snapshot. Repair from fresh
      // source + frame records, never write the old snapshot back.
      if(!deckTransferBusy)refreshSourceStorage(src.id).catch(err=>console.warn('Deck statistics update failed',err));
    }
  }
  return {sources,count:frames.length,bytes};
}
async function effectiveByteLimit(currentBytes=0){
  let limit=MAX_BYTES;
  if(navigator.storage?.estimate){
    try{
      const e=await navigator.storage.estimate();
      const quota=Number(e.quota)||0,usage=Number(e.usage)||0;
      if(quota>0){
        const free=Math.max(0,quota-usage);
        limit=Math.min(limit,currentBytes+Math.max(0,free-25*1024*1024));
      }
    }catch(e){}
  }
  return limit;
}
function formatBytes(n){
  if(n<1024*1024)return Math.max(0,n/1024).toFixed(n<10240?1:0)+'KB';
  return (n/1024/1024).toFixed(1)+'MB';
}
function jsonApproxBytes(value){
  try{
    const text=JSON.stringify(value);
    return typeof TextEncoder!=='undefined'?new TextEncoder().encode(text).byteLength:text.length;
  }catch(e){return 0;}
}
async function creationHistoryBytes(){
  try{
    const all=typeof dbAll==='function'?await dbAll():[];
    return all.reduce((n,x)=>n+jsonApproxBytes(x),0);
  }catch(e){return 0;}
}
// Storage totals are approximate. Coalesce renders and refresh on the next read
// after a five-second TTL; local committed favorite mutations invalidate immediately.
let favoriteBytesCache=null,favoriteBytesRequest=null,favoriteBytesRevision=0;
window.__memoryInvalidateFavoriteBytes=()=>{
  favoriteBytesRevision++;
  favoriteBytesCache=favoriteBytesRequest=null;
};
async function favoriteBytes(){
  if(favoriteBytesCache&&Date.now()-favoriteBytesCache.at<5000)return favoriteBytesCache.bytes;
  if(favoriteBytesRequest)return favoriteBytesRequest;
  const revision=favoriteBytesRevision;
  const request=(async()=>{
    try{
      const db=await openFavoriteDB();
      const all=await new Promise((resolve,reject)=>{
        const tx=db.transaction('dailyPhotos','readonly');
        const r=tx.objectStore('dailyPhotos').getAll();
        r.onsuccess=()=>resolve(r.result||[]);
        r.onerror=()=>reject(r.error);
        tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
      });
      const bytes=all.reduce((n,x)=>n+jsonApproxBytes(x),0);
      if(revision===favoriteBytesRevision)favoriteBytesCache={at:Date.now(),bytes};
      return bytes;
    }catch(e){
      console.warn('Could not estimate favorite storage',e);
      return favoriteBytesCache?.bytes??0;
    }
  })();
  favoriteBytesRequest=request;
  try{return await request;}
  finally{if(favoriteBytesRequest===request)favoriteBytesRequest=null;}
}
async function opfsPendingBytes(){
  try{
    const root=await opfsRoot();
    if(!root)return 0;
    let total=0;
    for await(const [name,handle] of root.entries()){
      if(!name.startsWith(OPFS_PREFIX)||handle.kind!=='file')continue;
      try{total+=(await handle.getFile()).size||0;}catch(e){}
    }
    return total;
  }catch(e){return 0;}
}
async function storageInfo(deckBytes){
  try{if(window.__memoryHistoryMigrationPromise)await window.__memoryHistoryMigrationPromise;}catch(e){}
  const [historyBytes,favoritesBytes,tempBytes]=await Promise.all([
    creationHistoryBytes(),favoriteBytes(),opfsPendingBytes()
  ]);
  const total=Math.max(0,Number(deckBytes)||0)+historyBytes+favoritesBytes+tempBytes;
  const appText='このアプリの保存データ：約'+formatBytes(total);
  const parts=[
    '保存済み動画 '+formatBytes(deckBytes),
    'ルーレット履歴 '+formatBytes(historyBytes),
    'お気に入り '+formatBytes(favoritesBytes)
  ];
  if(tempBytes>0)parts.push('処理中の一時動画 '+formatBytes(tempBytes));
  let browserText='このブラウザでは詳細情報を取得できません。';
  if(navigator.storage?.estimate){
    try{
      const e=await navigator.storage.estimate();
      const usage=Number(e.usage)||0,quota=Number(e.quota)||0;
      const persistent=navigator.storage.persisted?await navigator.storage.persisted():false;
      const detail=[];
      if(quota)detail.push('同じサイト由来の保存領域：'+formatBytes(usage)+' 使用 / 上限 約'+formatBytes(quota));
      detail.push('保存保護：'+(persistent?'有効':'通常'));
      browserText=detail.join('\n');
    }catch(e){}
  }
  return {appText,breakdownText:'内訳：'+parts.join(' ・ '),browserText,total,historyBytes,favoritesBytes,tempBytes};
}

function sourceProgressState(src){
  if(src?.analysisPending){
    const blocked=src.analysisRetryBlocked;
    if(blocked)return {pending:true,percent:0,text:blocked==='frames'||blocked==='quota'?'容量または写真数の上限 ・ 空きを確保してください':blocked==='invalid'?'動画を読み取れません ・ 元動画を選び直してください':'自動再試行の上限 ・ 元動画を選び直してください'};
    return {
      pending:true,
      text:src.resumeNeedsFile
        ? 'シーン分析未完了 ・ 同じ動画を選ぶと分析を再開'
        : (analysisResumeSourceIds.has(src.id)||src.analysisResuming?'シーン分析を自動再開中':'シーン分析の再開待ち'),
      percent:0
    };
  }
  return {pending:false,text:'',percent:100};
}
function renderProcessingSummary(sources){
  if(!deckProcessingSummary)return;
  const list=(sources||[]).filter(src=>src?.analysisPending);
  if(!list.length){
    deckProcessingSummary.hidden=true;
    deckProcessingSummary.textContent='';
    return;
  }
  const blocked=list.filter(src=>src.analysisRetryBlocked).length;
  const needsFile=list.filter(src=>!src.analysisRetryBlocked&&src.resumeNeedsFile).length;
  const resuming=list.length-needsFile-blocked;
  const parts=['シーン分析 '+list.length+'本'];
  if(resuming)parts.push('自動再開中 '+resuming+'本');
  if(blocked)parts.push('再試行停止 '+blocked+'本');
  if(needsFile)parts.push('中断 '+needsFile+'本（同じ動画を選ぶと分析を再開）');
  deckProcessingSummary.textContent=parts.join(' ・ ');
  deckProcessingSummary.hidden=false;
}
function patchSourceProgressState(sourceId,patch){
  const src=lastDeckSources.find(x=>x.id===sourceId);
  if(src)Object.assign(src,patch);
  const state=sourceProgressState(src||patch);
  document.querySelectorAll('[data-source-id="'+CSS.escape(String(sourceId))+'"]').forEach(card=>{
    const progress=card.querySelector('.deckVideoProgress');
    if(!state.pending){
      progress?.remove();
      return;
    }
    const text=card.querySelector('.deckVideoProgressText');
    const fill=card.querySelector('.deckVideoProgressFill');
    if(text)text.textContent=state.text;
    if(fill)fill.style.width=(state.percent||0)+'%';
  });
  renderProcessingSummary(lastDeckSources);
}

function sourceDrawCount(src){
  const count=Number(src?.drawCount);
  return Number.isFinite(count)&&count>=0?Math.floor(count):0;
}
function filteredSortedSources(sources){
  const q=(deckSearch?.value||'').trim().toLowerCase();
  const sort=deckSort?.value||'newest';
  return sources
    .filter(src=>!q||sourceSearchText(src).includes(q))
    .sort((a,b)=>{
      if(sort==='mostPlayed'){
        const diff=sourceDrawCount(b)-sourceDrawCount(a);
        if(diff)return diff;
      }
      const d=sourceMomentDate(a)-sourceMomentDate(b);
      return sort==='oldest'?d:-d;
    });
}
function makeSourceTile(src,{selectable=false,manageable=false}={}){
  const card=document.createElement('article');
  card.className='deckVideoTile'+(selectedSourceIds.has(src.id)?' selected':'');
  card.dataset.sourceId=src.id;

  const choose=document.createElement('button');
  choose.type='button';
  choose.className='deckVideoPick';
  choose.setAttribute('aria-pressed',selectedSourceIds.has(src.id)?'true':'false');
  const displayName=sourceDisplayName(src);
  choose.setAttribute('aria-label',displayName+(selectedSourceIds.has(src.id)?' 選択済み':' 選択する'));

  const media=document.createElement('div');
  media.className='deckVideoThumb';
  const img=document.createElement('img');
  img.alt='';
  img.loading='lazy';
  img.decoding='async';
  loadSourceThumbnail(src,img);
  const play=document.createElement('span');
  play.className='deckVideoIcon';
  play.textContent='▶';
  const check=document.createElement('span');
  check.className='deckVideoCheck';
  check.textContent='✓';
  const duration=document.createElement('span');
  duration.className='deckVideoDuration';
  duration.textContent=formatDuration(src.duration);
  media.append(img,play,check,duration);

  const info=document.createElement('div');
  info.className='deckVideoInfo';
  const name=document.createElement('strong');
  name.dataset.noI18n='';name.textContent=displayName;
  const meta=document.createElement('small');
  meta.textContent=(Number(src.candidateCount)||0)+'個の一瞬 ・ '+formatDuration(src.duration)
    +(deckSort?.value==='mostPlayed'?' ・ '+sourceDrawCount(src)+'回登場':'');
  info.append(name,meta);
  const progressState=sourceProgressState(src);
  if(progressState.pending){
    const progress=document.createElement('div');
    progress.className='deckVideoProgress';
    const progressText=document.createElement('span');
    progressText.className='deckVideoProgressText';
    progressText.textContent=progressState.text;
    const track=document.createElement('span');
    track.className='deckVideoProgressTrack';
    const fill=document.createElement('span');
    fill.className='deckVideoProgressFill';
    fill.style.width=(progressState.percent||0)+'%';
    track.appendChild(fill);
    progress.append(progressText,track);
    info.appendChild(progress);
  }
  choose.append(media,info);

  if(selectable){
    choose.onclick=async()=>{
      if(selectedSourceIds.has(src.id))selectedSourceIds.delete(src.id);
      else selectedSourceIds.add(src.id);
      await saveSelectedSources();
      updateSelectionStatus(lastDeckSources);
      renderSourceLibraries();
    };
  }else{
    choose.disabled=true;
    choose.setAttribute('aria-disabled','true');
  }
  card.appendChild(choose);

  if(manageable){
    const del=document.createElement('button');
    del.type='button';
    del.className='deckVideoDelete';
    del.setAttribute('aria-label',displayName+'を保存済み動画から削除');
    del.textContent='×';
    del.onclick=async e=>{
      e.preventDefault();e.stopPropagation();
      if(!confirm('「'+displayName+'」を保存済み動画から削除しますか？'))return;
      await deleteSource(src.id);
      await renderDeck();
    };
    card.appendChild(del);
  }
  window.MemoryI18n.localize(card);
  return card;
}
function renderGroupedLibrary(container,sources,options){
  container.innerHTML='';
  const visible=filteredSortedSources(sources);
  if(!visible.length){
    container.innerHTML='<div class="note">'+(sources.length?'検索条件に合う動画がありません。':'追加した動画がここに並びます。')+'</div>';
    return;
  }
  const mostPlayed=deckSort?.value==='mostPlayed';
  let currentKey=null,grid=null;
  for(const src of visible){
    const key=mostPlayed?'mostPlayed':sourceMonthKey(src);
    if(key!==currentKey){
      currentKey=key;
      const section=document.createElement('section');
      section.className='deckMonthGroup';
      const head=document.createElement('div');
      head.className='deckMonthHead';
      const title=document.createElement('strong');
      title.textContent=mostPlayed?'よく遊んだ動画':sourceMonthLabel(src);
      const count=document.createElement('span');
      count.textContent=(mostPlayed?visible.length:visible.filter(x=>sourceMonthKey(x)===key).length)+'本';
      head.append(title,count);
      grid=document.createElement('div');
      grid.className='deckVideoGrid';
      section.append(head,grid);
      container.appendChild(section);
    }
    grid.appendChild(makeSourceTile(src,options));
  }
}
function renderSourceLibraries(){
  thumbnailObserver?.disconnect();
  renderGroupedLibrary(deckPicker,lastDeckSources,{selectable:!libraryManageMode,manageable:libraryManageMode});
  if(deckSources)renderGroupedLibrary(deckSources,lastDeckSources,{selectable:false,manageable:true});
}
function syncLibraryManageMode(){
  deckCard.classList.toggle('manage-mode',libraryManageMode);
  if(deckLibraryManageBtn)deckLibraryManageBtn.textContent=libraryManageMode?'管理を終了':'動画を管理';
  if(deckLibraryManageNote)deckLibraryManageNote.textContent=libraryManageMode
    ? '削除したい動画の × を押してください。ルーレット用の選択は一時停止しています。'
    : 'タップして今回使う動画を選びます。';
  renderSourceLibraries();
}

let drawCountMigrationPromise=null;
// The existing per-roulette drawHistory retains only the most recent 40 results.
// Import what remains once, without overwriting counters already restored from backup.
async function migrateSavedDrawCounts(){
  const marker='deckSourceDrawCountMigrationV1';
  if(await metaGet(marker))return;
  const creations=typeof dbAll==='function'?await dbAll():[];
  const counts=new Map();
  for(const creation of creations){
    for(const hit of (Array.isArray(creation?.drawHistory)?creation.drawHistory:[])){
      if(!hit?.deckMode||!hit.sourceVideoId)continue;
      counts.set(hit.sourceVideoId,(counts.get(hit.sourceVideoId)||0)+1);
    }
  }
  const db=await openDB();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction([SOURCE_STORE,META_STORE],'readwrite');
    const sourceStore=tx.objectStore(SOURCE_STORE);
    for(const [sourceId,count] of counts){
      const req=sourceStore.get(sourceId);
      req.onsuccess=()=>{
        const src=req.result;
        if(src&&src.drawCount===undefined){
          sourceStore.put({...src,drawCount:count});
        }
      };
    }
    tx.objectStore(META_STORE).put({key:marker,value:true,updatedAt:Date.now()});
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
  });
}
function ensureSavedDrawCounts(){
  if(!drawCountMigrationPromise){
    drawCountMigrationPromise=migrateSavedDrawCounts().catch(err=>{
      drawCountMigrationPromise=null;
      console.warn('Previous draw counts could not be migrated',err);
    });
  }
  return drawCountMigrationPromise;
}
// Count only confirmed stops, not selections, starts, or interrupted spins.
// Each increment reads the latest IndexedDB record within a readwrite transaction.
window.__memoryDeckRecordDraw=sourceId=>{
  if(!sourceId)return;
  openDB().then(db=>new Promise((resolve,reject)=>{
    const tx=db.transaction(SOURCE_STORE,'readwrite');
    const store=tx.objectStore(SOURCE_STORE);
    let nextCount=null;
    const req=store.get(sourceId);
    req.onsuccess=()=>{
      const src=req.result;
      if(!src)return;
      nextCount=sourceDrawCount(src)+1;
      store.put({...src,drawCount:nextCount,lastDrawnAt:Date.now()});
    };
    tx.oncomplete=()=>resolve(nextCount);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
  })).then(nextCount=>{
    if(nextCount===null)return;
    const src=lastDeckSources.find(x=>x.id===sourceId);
    if(src)src.drawCount=Math.max(sourceDrawCount(src),nextCount);
    if(deckSort?.value==='mostPlayed'&&document.body.dataset.appView==='library'){
      renderSourceLibraries();
    }
  }).catch(err=>console.error('Could not save video draw count',err));
};

async function renderDeck(){
  const generation=++deckRenderGeneration;
  await ensureSavedDrawCounts();
  const s=await stats();
  await loadSelectedSources();
  if(generation!==deckRenderGeneration)return;
  lastDeckSources=s.sources;
  const validIds=new Set(s.sources.map(x=>x.id));
  for(const id of [...selectedSourceIds])if(!validIds.has(id))selectedSourceIds.delete(id);
  updateSelectionStatus(s.sources);
  renderProcessingSummary(s.sources);
  const storage=await storageInfo(s.bytes);
  if(generation!==deckRenderGeneration)return;
  if(deckStorage)deckStorage.textContent=storage.appText;
  if(appStorageBreakdown)appStorageBreakdown.textContent=storage.breakdownText;
  if(browserStorageDetails)window.MemoryI18n.setText(browserStorageDetails,storage.browserText);
  renderSourceLibraries();
}
async function deleteSource(sourceId){
  if(deckTransferBusy){alert('バックアップまたは復元が実行中です');return;}
  selectedSourceIds.delete(sourceId);
  invalidateSourceJobs(sourceId);
  const deletedSource=await withDeckMutation(async()=>{
    const db=await openDB();
    return new Promise((res,rej)=>{
      const tx=db.transaction([SOURCE_STORE,FRAME_STORE,REPLAY_STORE,META_STORE],'readwrite',{durability:'strict'});
      const ss=tx.objectStore(SOURCE_STORE),fs=tx.objectStore(FRAME_STORE),rs=tx.objectStore(REPLAY_STORE),ms=tx.objectStore(META_STORE);
      const deleted=new Set(),source=ss.get(sourceId);
      ss.delete(sourceId);
      const req=fs.index('sourceVideoId').openCursor(IDBKeyRange.only(sourceId));
      req.onsuccess=()=>{
        const cur=req.result;
        if(cur){deleted.add(cur.primaryKey);rs.delete(cur.primaryKey);cur.delete();cur.continue();return;}
        const draw=ms.get('drawState');
        draw.onsuccess=()=>{const record=draw.result;if(!record?.value)return;const state=record.value;
          ms.put({...record,value:{...state,universeIds:(state.universeIds||[]).filter(id=>!deleted.has(id)),remainingIds:(state.remainingIds||[]).filter(id=>!deleted.has(id))},updatedAt:Date.now()});};
        const selection=ms.get('selectedSourceIds');
        selection.onsuccess=()=>{const record=selection.result;if(Array.isArray(record?.value))ms.put({...record,value:record.value.filter(id=>id!==sourceId),updatedAt:Date.now()});};
      };
      tx.oncomplete=()=>res(source.result);tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
    });
  });
  // Release the deck mutation before waiting for the source-file lock.
  // The copy may be waiting for a short deck mutation of its own.
  await withSourceFileLock(sourceId,async()=>{
    const incarnation=deletedSource?.sourceIncarnation??null;
    if(!sourceMatches(await sourceRecord(sourceId),incarnation))await removeOpfsForSource(sourceId,incarnation);
  });
  if(!processing)resumeInterruptedAnalyses().catch(console.warn);
}
async function existingSource(fingerprint){
  const all=await getAll(SOURCE_STORE);
  return all.find(x=>x.fingerprint===fingerprint)||null;
}
async function saveSourceAndFrames(source,frames,replays,job,create=false){
  return withDeckMutation(async()=>{
    checkSourceJob(source.id,job.version,job.epoch);
    const db=await openDB();
    return new Promise((res,rej)=>{
      const tx=db.transaction([SOURCE_STORE,FRAME_STORE,REPLAY_STORE],'readwrite',{durability:'strict'});
      const ss=tx.objectStore(SOURCE_STORE),fs=tx.objectStore(FRAME_STORE),rs=tx.objectStore(REPLAY_STORE);
      let reason=null;
      const req=ss.get(source.id);
      req.onsuccess=()=>{
        try{
          checkSourceJob(source.id,job.version,job.epoch);
          const current=req.result;
          if(create){if(current)throw deckJobError('cancelled','動画IDが既に存在します');ss.add(source);return;}
          if(!sourceMatches(current,job.incarnation)||!current.analysisPending)throw deckJobError('cancelled','動画の分析は既に完了または削除されました');
          const saved={...current,...source};
          for(const key of ['opfsName','opfsReady','opfsWriting','opfsSize','opfsSavedAt','resumeNeedsFile','drawCount']){
            if(key in current)saved[key]=current[key];
          }
          if(frames.length){
            const keys=fs.count(),sources=ss.getAll();
            let pending=2;
            const commit=()=>{
              if(--pending)return;
              try{
                checkSourceJob(source.id,job.version,job.epoch);
                if(keys.result+frames.length>MAX_FRAMES)throw deckJobError('frames','思い出デッキは最大'+MAX_FRAMES+'個です');
                const otherBytes=sources.result.filter(x=>x.id!==source.id).reduce((n,x)=>n+(Number(x.storageBytes)||0),0);
                if(otherBytes+(Number(saved.storageBytes)||0)>MAX_BYTES)throw deckJobError('quota','デッキの保存容量が上限に達しています');
                ss.put(saved);frames.forEach(x=>fs.add(x));replays.forEach(x=>rs.add(x));
              }catch(e){reason=e;tx.abort();}
            };
            keys.onsuccess=commit;sources.onsuccess=commit;
          }else ss.put(saved);
        }catch(e){reason=e;tx.abort();}
      };
      tx.oncomplete=res;tx.onerror=()=>rej(reason||tx.error);tx.onabort=()=>rej(reason||tx.error||new Error('IndexedDB transaction aborted'));
    });
  });
}

// A patch callback sees the latest record in the same transaction. Missing
// sources and cancelled generations are no-ops; never recreate a source.
async function updateSourceRecord(sourceId,patch,options={}){
  const version=options.version??sourceJobVersion(sourceId);
  const write=async()=>{
    if(version!==sourceJobVersion(sourceId))return null;
    const db=await openDB();
    return new Promise((res,rej)=>{
      const tx=db.transaction(options.readFrames?[SOURCE_STORE,FRAME_STORE]:SOURCE_STORE,'readwrite',{durability:'strict'});
      const store=tx.objectStore(SOURCE_STORE),req=store.get(sourceId);
      let result=null,reason=null;
      const apply=(src,frames)=>{
        if(!sourceMatches(src,options.incarnation)||version!==sourceJobVersion(sourceId))return;
        try{const delta=typeof patch==='function'?patch(src,frames):patch;
          if(delta)store.put({...src,...delta});result=delta?{...src,...delta}:src;
        }catch(e){reason=e;tx.abort();}
      };
      req.onsuccess=()=>{
        if(!req.result)return;
        if(options.readFrames){const frames=tx.objectStore(FRAME_STORE).index('sourceVideoId').getAll(IDBKeyRange.only(sourceId));frames.onsuccess=()=>apply(req.result,frames.result);}
        else apply(req.result);
      };
      tx.oncomplete=()=>res(result);tx.onerror=()=>rej(reason||tx.error);tx.onabort=()=>rej(reason||tx.error||new Error('IndexedDB transaction aborted'));
    });
  };
  return options.insideMutation?write():withDeckMutation(write);
}
function opfsFileName(sourceId,incarnation=null){
  return OPFS_PREFIX+sourceId+(incarnation?'~'+incarnation:'')+'.video';
}
async function opfsRoot(){
  if(!navigator.storage?.getDirectory)return null;
  try{return await navigator.storage.getDirectory();}catch(e){return null;}
}
async function removeOpfsFileByName(name){
  if(!name)return;
  const root=await opfsRoot();
  if(!root)return;
  try{await root.removeEntry(name);}catch(e){}
}
async function removeOpfsForSource(sourceId,incarnation){
  await removeOpfsFileByName(opfsFileName(sourceId,incarnation));
}
async function getOpfsResumeFile(src){
  const root=await opfsRoot();
  if(!root||!src?.id)return null;
  const name=opfsFileName(src.id,src.sourceIncarnation);
  if(src.opfsName&&src.opfsName!==name)return null;
  try{
    const handle=await root.getFileHandle(name);
    const file=await handle.getFile();
    if(Number(src.fileSize)>0&&file.size!==Number(src.fileSize))return null;
    if(!file.size)return null;
    return file;
  }catch(e){return null;}
}
async function cleanupSourceOpfsIfComplete(sourceId,version=sourceJobVersion(sourceId),expectedIncarnation){
  if(version!==sourceJobVersion(sourceId)||opfsWriteJobs.has(opfsFileName(sourceId,expectedIncarnation)))return;
  return withSourceFileLock(sourceId,async()=>{
    if(version!==sourceJobVersion(sourceId))return;
    const src=await sourceRecord(sourceId);
    if(!sourceMatches(src,expectedIncarnation)||src.analysisPending)return;
    const incarnation=src.sourceIncarnation??null;
    const name=opfsFileName(sourceId,incarnation);
    if(opfsWriteJobs.has(name))return;
    const frames=await framesForSource(sourceId);
    if(!frames.length||pendingTargetsFromFrames(frames).length)return;
    // A failed capture leaves its pending bit set, so the original is retained.
    for(const frame of frames){const replay=await storeValue(REPLAY_STORE,frame.id);if(!Array.isArray(replay?.frames)||replay.frames.length<2||!replay.frames.every(validDeckImage))return;}
    // Lock order: source file first, then only the final metadata mutation.
    await withDeckMutation(async()=>{
      const latest=await sourceRecord(sourceId);
      if(version!==sourceJobVersion(sourceId)||!sourceMatches(latest,incarnation)||latest.analysisPending||latest.opfsWriting||opfsWriteJobs.has(name))return;
      await removeOpfsForSource(sourceId,incarnation);
      await updateSourceRecord(sourceId,{opfsReady:false,opfsWriting:false,opfsComplete:true,resumeNeedsFile:false,backgroundCompletedAt:Date.now()},{version,incarnation,insideMutation:true});
    });
  });
}
function persistSourceFileForResume(file,sourceId,incarnation=null){
  if(!file||!sourceId)return Promise.resolve(false);
  const name=opfsFileName(sourceId,incarnation);
  const inFlight=opfsWriteJobs.get(name);
  if(inFlight)return inFlight.promise;
  const version=sourceJobVersion(sourceId);
  // Copying a large file must not hold RESTORE_LOCK or enter the deck drain set.
  // Only its short metadata updates participate in deck mutations.
  const raw=withSourceFileLock(sourceId,async()=>{
    const src=await sourceRecord(sourceId);
    if(!sourceMatches(src,incarnation)||version!==sourceJobVersion(sourceId))return false;
    const root=await opfsRoot();
    const patch=async delta=>{
      const saved=await updateSourceRecord(sourceId,delta,{version,incarnation});
      if(saved)patchSourceProgressState(sourceId,delta);
      return saved;
    };
    if(!root){await patch({opfsReady:false,resumeNeedsFile:true,opfsWriting:false});return false;}
    let writable=null,created=false;
    try{
      const existing=await getOpfsResumeFile(src);
      if(existing?.size===Number(file.size))return !!await patch({opfsName:name,opfsReady:true,opfsWriting:false,resumeNeedsFile:false});
      if(!await patch({opfsName:name,opfsReady:false,resumeNeedsFile:false,opfsWriting:true}))return false;
      checkSourceJob(sourceId,version);
      const handle=await root.getFileHandle(name,{create:true});created=true;
      writable=await handle.createWritable();
      checkSourceJob(sourceId,version);
      await writable.write(file);
      checkSourceJob(sourceId,version);
      if(!sourceMatches(await sourceRecord(sourceId),incarnation))throw deckJobError('cancelled','動画は削除されました');
      await writable.close();writable=null;
      const saved=await handle.getFile();
      if(!saved.size||saved.size!==Number(file.size))throw new Error('temporary video size mismatch');
      if(!await patch({opfsName:name,opfsReady:true,opfsWriting:false,resumeNeedsFile:false,opfsSize:saved.size,opfsSavedAt:Date.now()})){
        if(!sourceMatches(await sourceRecord(sourceId),incarnation))await root.removeEntry(name).catch(()=>{});
        return false;
      }
      return true;
    }catch(err){
      if(writable)await writable.abort().catch(()=>{});
      const latest=await sourceRecord(sourceId);
      const retained=sourceMatches(latest,incarnation)?await getOpfsResumeFile(latest):null;
      if(created&&retained?.size!==Number(file.size))await root.removeEntry(name).catch(()=>{});
      if(version!==sourceJobVersion(sourceId)||!sourceMatches(latest,incarnation))return false;
      console.warn('temporary source save failed',err);
      if(retained?.size===Number(file.size)){
        return !!await patch({opfsName:name,opfsReady:true,opfsWriting:false,resumeNeedsFile:false,opfsSize:retained.size,opfsSavedAt:Date.now()});
      }
      await patch({opfsReady:false,opfsWriting:false,resumeNeedsFile:true});
      return false;
    }
  });
  const tracked=raw.finally(async()=>{
    if(opfsWriteJobs.get(name)?.promise===tracked)opfsWriteJobs.delete(name);
    await cleanupSourceOpfsIfComplete(sourceId,version,incarnation).catch(()=>{});
    renderDeck().catch(()=>{});
    await resumeInterruptedAnalyses().catch(console.warn);
  });
  opfsWriteJobs.set(name,{sourceId,promise:tracked});
  return tracked;
}
async function clearOpfsSourceFiles(sources){
  // Never sweep arbitrary names after clear: another tab may have added a video.
  for(const {id,sourceIncarnation=null} of sources)await withSourceFileLock(id,async()=>{
    if(!sourceMatches(await sourceRecord(id),sourceIncarnation))await removeOpfsForSource(id,sourceIncarnation);
  });
}
async function cleanupStaleBackupExports(){
  // With Web Locks this runs exclusively. Otherwise only age-qualified
  // OPFS exports are eligible; never sweep another tab's recent export.
  const root=await opfsRoot();
  if(!root)return;
  try{
    for await(const [name,handle] of root.entries()){
      const match=/^memory-moments-backup-export-(\d+)(?:-[a-z0-9]+)?\.mmrbackup$/.exec(name);
      if(match&&Date.now()-Number(match[1])>24*60*60*1000){
        try{
          if(deckTransferBusy||handle.kind!=='file')continue;
          const file=await handle.getFile();
          if(Date.now()-file.lastModified<=24*60*60*1000)continue;
          if(!deckTransferBusy)await root.removeEntry(name);
        }catch(e){}
      }
    }
  }catch(e){}
}
function pendingTargetsFromFrames(frames){
  return (frames||[]).map(x=>({
    id:x.id,time:x.timestamp,imageSize:Number(x.imageSize)||0,
    needImage:!!x.imagePending,
    needReplay:!(Number(x.replayFrameCount)>=2&&Number(x.replaySize)>0)
  })).filter(x=>x.needImage||x.needReplay);
}
function resumePendingBackgroundWork(){
  if(deckClearInProgress)return Promise.resolve();
  if(deckTransferBusy){deckTransferResumeDeferred=true;return Promise.resolve();}
  if(backgroundResumePromise)return backgroundResumePromise;
  backgroundResumePromise=resumePendingBackgroundWorkOnce().finally(()=>{backgroundResumePromise=null;});
  return backgroundResumePromise;
}
async function resumePendingBackgroundWorkOnce(){
  const sources=await getAll(SOURCE_STORE);
  const root=await opfsRoot();
  if(root&&navigator.locks?.request){
    try{
      for await(const [name,handle] of root.entries()){
        if(!name.startsWith(OPFS_PREFIX)||!name.endsWith('.video')||handle.kind!=='file')continue;
        const stem=name.slice(OPFS_PREFIX.length,-'.video'.length);
        const separator=stem.lastIndexOf('~');
        const sourceId=separator<0?stem:stem.slice(0,separator);
        if(!sourceId||opfsWriteJobs.has(name))continue;
        await withSourceFileLock(sourceId,async()=>{
          if(opfsWriteJobs.has(name))return;
          const latest=await sourceRecord(sourceId);
          if(!latest||opfsFileName(sourceId,latest.sourceIncarnation)!==name){await root.removeEntry(name).catch(()=>{});return;}
          if(latest.opfsWriting)return;
          try{const file=await handle.getFile();if(!file.size&&!opfsWriteJobs.has(name))await root.removeEntry(name);}catch(e){}
        });
      }
    }catch(e){}
  }
  const jobs=[];
  for(const src of sources){
    if(deckTransferBusy){deckTransferResumeDeferred=true;break;}
    const version=sourceJobVersion(src.id),incarnation=src.sourceIncarnation??null;
    const name=opfsFileName(src.id,incarnation);
    if(opfsWriteJobs.has(name)||src.analysisPending)continue;
    const frames=await framesForSource(src.id);
    const targets=pendingTargetsFromFrames(frames);
    if(!targets.length){
      await cleanupSourceOpfsIfComplete(src.id,version,incarnation);
      continue;
    }
    await withSourceFileLock(src.id,async()=>{
      if(version!==sourceJobVersion(src.id)||opfsWriteJobs.has(name))return;
      const latest=await sourceRecord(src.id);
      if(!sourceMatches(latest,incarnation)||latest.analysisPending)return;
      const file=await getOpfsResumeFile(latest);
      if(!file&&latest.opfsWriting&&!navigator.locks?.request)return;
      const saved=await updateSourceRecord(src.id,{opfsReady:!!file,resumeNeedsFile:!file,opfsWriting:false},{version,incarnation});
      if(saved&&file)jobs.push({file,sourceId:src.id,targets,resumed:true,version,incarnation});
    });
  }
  enqueueBackgroundJobs(jobs);
  renderDeck().catch(()=>{});
}


const ANALYSIS_RETRY_LIMIT=3;
function analysisFailureKind(err){return err?.deckFailureKind||(err?.name==='QuotaExceededError'?'quota':'temporary');}
function analysisRetryPatch(src,kind,message,capacity){
  const retries=Math.max(0,Number(src.analysisRetryCount)||0)+(kind==='temporary'?1:0);
  const blocked=kind==='frames'||kind==='quota'||kind==='invalid'?kind:retries>=ANALYSIS_RETRY_LIMIT?'retry-limit':null;
  return {analysisPending:true,analysisResuming:false,analysisRetryCount:retries,analysisRetryBlocked:blocked,
    analysisRetryAfter:blocked?0:Date.now()+15000*Math.max(1,retries),analysisLastError:String(message),
    analysisBlockedCount:capacity?.count??null,analysisBlockedHeadroom:capacity?.headroom??null};
}
async function recordAnalysisFailure(id,version,err,incarnation){
  const kind=analysisFailureKind(err);
  if(kind==='cancelled'||version!==sourceJobVersion(id))return;
  const current=await stats();
  const capacity={count:current.count,headroom:Math.max(0,(await effectiveByteLimit(current.bytes))-current.bytes)};
  const saved=await updateSourceRecord(id,src=>src.analysisPending?analysisRetryPatch(src,kind,err?.message||err,capacity):null,{version,incarnation});
  if(!saved||!saved.analysisPending)return;
  if(kind==='invalid'){
    // Only a failed analysis with no saved moments may discard its temporary video.
    await withSourceFileLock(id,async()=>{
      await withDeckMutation(async()=>{
        const latest=await sourceRecord(id);
        if(version!==sourceJobVersion(id)||!sourceMatches(latest,incarnation)||!latest.analysisPending||latest.analysisRetryBlocked!=='invalid'||(await framesForSource(id)).length)return;
        await removeOpfsForSource(id,latest.sourceIncarnation);
        await updateSourceRecord(id,{opfsReady:false,opfsWriting:false,resumeNeedsFile:true},{version,incarnation,insideMutation:true});
      });
    });
  }else if(version===sourceJobVersion(id)&&!saved.analysisRetryBlocked)scheduleAnalysisRetry(saved.analysisRetryAfter);
  if(deckNotice){deckNotice.textContent=String(err?.message||err)+(saved.analysisRetryBlocked?' 自動再試行を停止しました。容量を確保するか元動画を選び直してください。':' 元動画を保持して再試行します（保存済みの場合）。');deckNotice.className='note deckNotice warn';}
}
function cancelAnalysisRetry(){
  if(analysisRetryTimer!==null)clearTimeout(analysisRetryTimer);
  analysisRetryTimer=null;analysisRetryAt=Infinity;
}
function scheduleAnalysisRetry(at){
  if(analysisRetryTimer&&analysisRetryAt<=at)return;
  if(analysisRetryTimer)clearTimeout(analysisRetryTimer);
  analysisRetryAt=at;
  analysisRetryTimer=setTimeout(()=>{analysisRetryTimer=null;analysisRetryAt=Infinity;resumeInterruptedAnalyses().catch(console.warn);},Math.max(1000,at-Date.now()));
}
function analysisCanResume(src,capacity,now=Date.now()){
  if(!src.analysisPending||Number(src.analysisRetryCount)>=ANALYSIS_RETRY_LIMIT)return false;
  if(src.resumeNeedsFile&&!src.opfsWriting)return false;
  const blocked=src.analysisRetryBlocked;
  if(blocked==='frames')return capacity.count<MAX_FRAMES&&capacity.count<Number(src.analysisBlockedCount);
  if(blocked==='quota')return capacity.headroom>Math.max(0,Number(src.analysisBlockedHeadroom)||0)+1024*1024;
  if(blocked)return false;
  return !(Number(src.analysisRetryAfter)>now);
}
async function resumeInterruptedAnalyses(){
  if(deckClearInProgress)return;
  if(deckTransferBusy){deckTransferResumeDeferred=true;return;}
  if(processing||document.hidden)return;
  if(analysisResumeScanning){analysisResumeRescan=true;return;}
  analysisResumeScanning=true;
  const epoch=deckJobEpoch;
  try{
    const sources=await getAll(SOURCE_STORE);
    const current=await stats();
    const capacity={count:current.count,headroom:Math.max(0,(await effectiveByteLimit(current.bytes))-current.bytes)};
    const pending=sources.filter(src=>analysisCanResume(src,capacity)&&!analysisResumeSourceIds.has(src.id)&&!opfsWriteJobs.has(opfsFileName(src.id,src.sourceIncarnation))&&analysisLocalBlocked.get(src.id)!==sourceJobVersion(src.id));
    const future=sources.filter(src=>src.analysisPending&&!src.analysisRetryBlocked&&Number(src.analysisRetryAfter)>Date.now()).map(src=>Number(src.analysisRetryAfter));
    if(epoch!==deckJobEpoch||deckClearInProgress)return;
    if(future.length)scheduleAnalysisRetry(Math.min(...future));
    if(!pending.length)return;
    const jobs=[];
    for(const src of pending){
      const version=sourceJobVersion(src.id),incarnation=src.sourceIncarnation??null;
      const file=await withSourceFileLock(src.id,async()=>{
        const latest=await sourceRecord(src.id);
        if(!sourceMatches(latest,incarnation)||!latest.analysisPending||version!==sourceJobVersion(src.id))return null;
        const original=await getOpfsResumeFile(latest);
        if(original)return original;
        // With Web Locks an active writer would still hold this lock.
        if(latest.opfsWriting&&!navigator.locks?.request)return null;
        if(latest.opfsWriting)await removeOpfsForSource(src.id,incarnation);
        const patch={analysisResuming:false,resumeNeedsFile:true,opfsReady:false,opfsWriting:false};
        if(await updateSourceRecord(src.id,patch,{version,incarnation}))patchSourceProgressState(src.id,patch);
        return null;
      });
      if(version!==sourceJobVersion(src.id)||!sourceMatches(await sourceRecord(src.id),incarnation))continue;
      if(file)jobs.push({src,file,version,incarnation});
    }
    if(!jobs.length){renderDeck().catch(()=>{});return;}
    jobs.forEach(x=>analysisResumeSourceIds.add(x.src.id));
    analysisResumeQueue=analysisResumeQueue.then(async()=>{
      for(const {src,file,version,incarnation} of jobs){
        let exists=false;
        try{
          const current=await sourceRecord(src.id);
          exists=sourceMatches(current,incarnation)&&current.analysisPending;
        }catch(err){console.warn('analysis source lookup failed',err);}
        if(processing||deckTransferBusy||version!==sourceJobVersion(src.id)||!exists){
          if(deckTransferBusy)deckTransferResumeDeferred=true;
          analysisResumeSourceIds.delete(src.id);
          continue;
        }
        processing=true;
        fileInput.disabled=true;
        try{
          const patch={analysisResuming:true,resumeNeedsFile:false};
          const updated=await updateSourceRecord(src.id,patch,{version,incarnation}).catch(err=>{
            analysisLocalBlocked.set(src.id,version);
            throw err;
          });
          if(!updated)continue;
          patchSourceProgressState(src.id,patch);
          deckNotice.textContent='前回中断した動画のシーン分析を自動再開しています…';
          deckNotice.className='note deckNotice';
          const r=await extractOne(file,1,1,{skipResumeCopy:true,resumeSourceId:src.id,version,incarnation});
          if(r?.backgroundJob)enqueueBackgroundJobs([r.backgroundJob]);
          deckNotice.textContent='前回中断した動画の分析を再開しました。仕上げ処理を続けています。';
          deckNotice.className='note deckNotice ok';
        }catch(err){
          console.warn('analysis resume failed',err);
          // extractOne records the failure once, using the latest retry count.
        }finally{
          processing=false;
          fileInput.disabled=false;
          analysisResumeSourceIds.delete(src.id);
          renderDeck().catch(()=>{});
        }
      }
    }).catch(err=>console.warn('analysis resume queue failed',err)).finally(()=>{
      jobs.forEach(({src})=>analysisResumeSourceIds.delete(src.id));
      resumeInterruptedAnalyses().catch(console.warn);
    });
  }finally{
    analysisResumeScanning=false;
    if(analysisResumeRescan){
      analysisResumeRescan=false;
      resumeInterruptedAnalyses().catch(console.warn);
    }
  }
}

function replayTiming(targetTime,duration){
  const d=Math.max(.05,Number(duration)||0);
  const target=Math.max(0,Math.min(d-.04,Number(targetTime)||0));
  const reverse=target<EARLY_REPLAY_SECONDS;
  const start=reverse?target:Math.max(0,target-REPLAY_SECONDS);
  const end=reverse?Math.min(d-.04,target+REPLAY_SECONDS):target;
  return {target,start,end,span:Math.max(.04,end-start),mode:reverse?'reverse':'forward'};
}
function waitForMediaEvent(el,name,timeout=10000){
  if(name==='loadedmetadata'&&el.readyState>=1)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const done=()=>{cleanup();resolve();};
    const fail=()=>{cleanup();reject(deckJobError([3,4].includes(el.error?.code)?'invalid':'temporary','background video '+name+' failed'));};
    const timer=setTimeout(()=>{cleanup();reject(new Error('background video '+name+' timeout'));},timeout);
    const cleanup=()=>{clearTimeout(timer);el.removeEventListener(name,done);el.removeEventListener('error',fail);};
    el.addEventListener(name,done,{once:true});
    el.addEventListener('error',fail,{once:true});
  });
}
function checkDeckVideo(v){
  if(!Number.isFinite(v.duration)||v.duration<=0||!(v.videoWidth>0)||!(v.videoHeight>0))throw deckJobError('invalid','動画の長さまたは画像を取得できません');
}
async function waitForDeckFrame(v,timeout=6000){
  const deadline=Date.now()+timeout;
  while((v.seeking||v.readyState<2)&&!v.error&&Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,40));
  }
}
async function backgroundSeekTo(v,time,{exploration=false}={}){
  checkDeckVideo(v);
  const target=typeof time==='number'||(typeof time==='string'&&time.trim())?Number(time):NaN;
  if(!Number.isFinite(target))throw deckJobError('invalid','動画の再生位置が不正です');
  const safe=Math.max(0,Math.min(v.duration-.04,target));
  if(Math.abs(v.currentTime-safe)>.02){
    v.currentTime=safe;
    await waitForMediaEvent(v,'seeked',6000);
  }else if(v.seeking)await waitForMediaEvent(v,'seeked',6000);
  else if(v.readyState<2)v.currentTime=safe;
  // loadeddata only fires for the initial frame. A completed seek can
  // still be decoding, especially for local videos on WebKit.
  if(v.seeking||v.readyState<2)await waitForDeckFrame(v);
  await new Promise(r=>setTimeout(r,24));
  checkDeckVideo(v);
  if(v.error)throw deckJobError([3,4].includes(v.error.code)?'invalid':'temporary','動画のシークに失敗しました');
  const landed=Number(v.currentTime);
  if(v.seeking||v.readyState<2||!Number.isFinite(landed)||landed<0||landed>v.duration+.05)
    throw deckJobError('temporary','動画のシークに失敗しました');
  // Initial exploration selects the frame that actually landed, not an exact
  // pre-existing moment. Finalization still rejects a grossly different time.
  // A non-zero initial PTS / VFR can legitimately land beyond the first request.
  const tolerance=safe<.5?.5:.35;
  if(!exploration&&Math.abs(landed-safe)>tolerance)
    throw deckJobError('temporary','動画のシークに失敗しました');
  return landed;
}
async function captureAnalysisCandidate(v,canvas,cx,smallCtx,time){
  const landed=await backgroundSeekTo(v,time,{exploration:true});
  cx.drawImage(v,0,0,canvas.width,canvas.height);
  const dataUrl=canvas.toDataURL('image/jpeg',.84);
  if(!validDeckImage(dataUrl))throw deckJobError('temporary','有効な写真を取得できません');
  return {time:landed,dataUrl,...descriptorAndQuality(canvas,smallCtx)};
}
async function captureDeckImageBackground(v,canvas,cx,time){
  await backgroundSeekTo(v,time);
  const maxEdge=1280;
  const vw=Math.max(1,v.videoWidth||1),vh=Math.max(1,v.videoHeight||1);
  const scale=Math.min(1,maxEdge/Math.max(vw,vh));
  canvas.width=Math.max(2,Math.round(vw*scale));
  canvas.height=Math.max(2,Math.round(vh*scale));
  cx.drawImage(v,0,0,canvas.width,canvas.height);
  let dataUrl=canvas.toDataURL('image/webp',.82);
  if(!dataUrl.startsWith('data:image/webp'))dataUrl=canvas.toDataURL('image/jpeg',.82);
  if(!validDeckImage(dataUrl))throw deckJobError('temporary','有効な写真を取得できません');
  return {dataUrl,width:canvas.width,height:canvas.height,size:approxDataUrlBytes(dataUrl)};
}
async function captureReplayBurstBackground(v,canvas,cx,targetTime){
  checkDeckVideo(v);
  const timing=replayTiming(targetTime,v.duration);
  const firstSeekable=v.seekable?.length?v.seekable.start(0):0;
  if(firstSeekable>timing.start&&firstSeekable<timing.end){
    timing.start=firstSeekable;
    timing.span=Math.max(.04,timing.end-timing.start);
  }
  const vw=Math.max(1,v.videoWidth||1),vh=Math.max(1,v.videoHeight||1);
  const scale=Math.min(1,REPLAY_EDGE/Math.max(vw,vh));
  canvas.width=Math.max(2,Math.round(vw*scale));
  canvas.height=Math.max(2,Math.round(vh*scale));
  const frames=[];
  let bytes=0;
  for(let i=0;i<REPLAY_FRAME_COUNT;i++){
    const p=REPLAY_FRAME_COUNT===1?0:i/(REPLAY_FRAME_COUNT-1);
    await backgroundSeekTo(v,timing.start+timing.span*p);
    cx.drawImage(v,0,0,canvas.width,canvas.height);
    let dataUrl=canvas.toDataURL('image/webp',REPLAY_QUALITY);
    if(!dataUrl.startsWith('data:image/webp'))dataUrl=canvas.toDataURL('image/jpeg',REPLAY_QUALITY);
    if(!validDeckImage(dataUrl))throw deckJobError('temporary','有効なリプレイ画像を取得できません');
    frames.push(dataUrl);
    bytes+=approxDataUrlBytes(dataUrl);
  }
  if(timing.mode==='reverse')frames.reverse();
  return {frames,mode:timing.mode,span:timing.span,bytes,width:canvas.width,height:canvas.height,count:frames.length};
}
async function storeBackgroundImage(sourceId,frameId,stored,version=sourceJobVersion(sourceId),incarnation){
  if(!validDeckImage(stored?.dataUrl)||!(stored.width>0&&stored.height>0&&stored.size>0))return false;
  let frameFound=false;
  await withDeckMutation(async()=>{
  const db=await openDB();
  await new Promise((res,rej)=>{
    const tx=db.transaction([SOURCE_STORE,FRAME_STORE],'readwrite',{durability:'strict'});
    const fs=tx.objectStore(FRAME_STORE);
    const req=fs.get(frameId);
    req.onsuccess=()=>{
      const fr=req.result;
      if(!fr||fr.sourceVideoId!==sourceId||!fr.imagePending)return;
      const source=tx.objectStore(SOURCE_STORE).get(sourceId);
      source.onsuccess=()=>{
      if(!sourceMatches(source.result,incarnation)||version!==sourceJobVersion(sourceId))return;
      frameFound=true;
      fs.put({...fr,
        imageData:stored.dataUrl,width:stored.width,height:stored.height,
        imageSize:stored.size,imagePending:false
      });
      };
    };
    tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
  });
  });
  if(!frameFound||version!==sourceJobVersion(sourceId))return false;
  const ids=activeCreation?.deckCandidateIds||[];
  for(let i=0;i<ids.length;i++){
    if(ids[i]!==frameId||!activeCreation?.frames)continue;
    activeCreation.frames[i]=stored.dataUrl;
    if(typeof currentIndex!=='undefined'&&currentIndex===i&&typeof running!=='undefined'&&!running&&playImage){
      playImage.src=stored.dataUrl;
    }
  }
  return true;
}
// Resume videos are deleted after these writes complete; request a disk flush
// before completion rather than Chrome's default relaxed durability.
async function storeBackgroundReplay(sourceId,frameId,replay,version=sourceJobVersion(sourceId),incarnation){
  if(!Array.isArray(replay?.frames)||replay.frames.length<2||!replay.frames.every(validDeckImage))return false;
  let frameFound=false;
  await withDeckMutation(async()=>{
  const db=await openDB();
  await new Promise((res,rej)=>{
    const tx=db.transaction([SOURCE_STORE,FRAME_STORE,REPLAY_STORE],'readwrite',{durability:'strict'});
    const fs=tx.objectStore(FRAME_STORE),rs=tx.objectStore(REPLAY_STORE);
    const req=fs.get(frameId);
    req.onsuccess=()=>{
      const fr=req.result;
      if(!fr||fr.sourceVideoId!==sourceId)return;
      const source=tx.objectStore(SOURCE_STORE).get(sourceId);
      source.onsuccess=()=>{
      if(!sourceMatches(source.result,incarnation)||version!==sourceJobVersion(sourceId))return;
      const old=rs.get(frameId);
      old.onsuccess=()=>{
      if(version!==sourceJobVersion(sourceId)||old.result?.frames?.length>=2)return;
      frameFound=true;
      fs.put({...fr,
        replayMode:replay.mode,replaySpan:replay.span,replaySize:replay.bytes,
        replayWidth:replay.width,replayHeight:replay.height,replayFrameCount:replay.count,
        replayQuality:REPLAY_QUALITY,replayEdge:REPLAY_EDGE,replayPending:false
      });
      rs.put({
        id:frameId,frames:replay.frames,mode:replay.mode,span:replay.span,
        width:replay.width,height:replay.height,frameCount:replay.count,
        quality:REPLAY_QUALITY,edge:REPLAY_EDGE,size:replay.bytes,createdAt:Date.now()
      });
      };
      };
    };
    tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
  });
  });
  if(!frameFound||version!==sourceJobVersion(sourceId))return false;
  const ids=activeCreation?.deckCandidateIds||[];
  for(let i=0;i<ids.length;i++){
    if(ids[i]!==frameId)continue;
    if(activeCreation.deckReplayModes)activeCreation.deckReplayModes[i]=replay.mode;
    if(activeCreation.deckReplaySpans)activeCreation.deckReplaySpans[i]=replay.span;
  }
  return true;
}
async function refreshSourceStorage(sourceId,version=sourceJobVersion(sourceId),incarnation){
  const saved=await updateSourceRecord(sourceId,(src,frames)=>{
    const imageReadyCount=frames.filter(x=>!x.imagePending).length;
    const replayReadyCount=frames.filter(x=>Number(x.replayFrameCount)>=2&&Number(x.replaySize)>0).length;
    return {candidateCount:frames.length,
      storageBytes:frames.reduce((n,x)=>n+(Number(x.imageSize)||approxDataUrlBytes(x.imageData))+(Number(x.replaySize)||0),0)+(Number(src.thumbnailSize)||0),
      imageReadyCount,imagePending:Math.max(0,frames.length-imageReadyCount),
      replayReadyCount,replayPending:Math.max(0,frames.length-replayReadyCount)};
  },{readFrames:true,version,incarnation});
  if(saved)patchSourceProgressState(sourceId,saved);
  return saved;
}
async function runBackgroundMediaJob(job){
  if(!job?.file||!job.targets?.length)return;
  const version=job.version??sourceJobVersion(job.sourceId);
  const source=await sourceRecord(job.sourceId);
  if(version!==sourceJobVersion(job.sourceId)||!sourceMatches(source,job.incarnation))return;
  const incarnation=source.sourceIncarnation??null;
  const v=document.createElement('video');
  v.muted=true;v.playsInline=true;v.preload='auto';
  const canvas=document.createElement('canvas');
  const cx=canvas.getContext('2d');
  const url=URL.createObjectURL(job.file);
  try{
    v.src=url;v.load();
    await waitForMediaEvent(v,'loadedmetadata',10000);
    let currentBytes=(await stats()).bytes;
    const byteLimit=await effectiveByteLimit(currentBytes);
    checkDeckVideo(v);
    const remaining=job.targets.map(target=>({target,retry:false}));
    for(const {target,retry} of remaining){
      await waitForDeckTransfer();
      checkSourceJob(job.sourceId,version);
      if(!sourceMatches(await sourceRecord(job.sourceId),incarnation))return;
      if(!document.hidden&&typeof requestIdleCallback==='function'){
        await new Promise(r=>requestIdleCallback(()=>r(),{timeout:180}));
      }
      try{
        if(target.needImage){
          const stored=await captureDeckImageBackground(v,canvas,cx,target.time);
          const oldSize=Number(target.imageSize)||0;
          const delta=Math.max(0,stored.size-oldSize);
          if(currentBytes+delta<=byteLimit){
            const saved=await storeBackgroundImage(job.sourceId,target.id,stored,version,incarnation);
            if(saved){currentBytes+=delta;target.imageSize=stored.size;target.needImage=false;}
          }
        }
        if(target.needReplay){
          const replay=await captureReplayBurstBackground(v,canvas,cx,target.time);
          if(currentBytes+replay.bytes<=byteLimit){
            const saved=await storeBackgroundReplay(job.sourceId,target.id,replay,version,incarnation);
            if(saved){currentBytes+=replay.bytes;target.needReplay=false;}
          }
        }
      }catch(err){
        // A local seek/capture failure must not suppress the remaining moments.
        // The failed target remains pending; its source cannot be cleaned up.
        if(analysisFailureKind(err)!=='temporary')throw err;
        console.warn('background moment remains pending',target.id,err);
        if(!retry)remaining.push({target,retry:true});
      }
      await refreshSourceStorage(job.sourceId,version,incarnation).catch(()=>{});
    }
    checkSourceJob(job.sourceId,version);
    await refreshSourceStorage(job.sourceId,version,incarnation);
    await cleanupSourceOpfsIfComplete(job.sourceId,version,incarnation);
    const activeIds=new Set(activeCreation?.deckCandidateIds||[]);
    if(version===sourceJobVersion(job.sourceId)&&sourceMatches(await sourceRecord(job.sourceId),incarnation)&&activeCreation?.id&&job.targets.some(x=>activeIds.has(x.id))){
      try{
        const alreadySaved=typeof dbGet==='function'?await dbGet(activeCreation.id):null;
        if(alreadySaved&&typeof persistCreation==='function')await persistCreation(activeCreation);
      }catch(e){console.warn('background roulette history refresh failed',e);}
    }
  }catch(err){
    console.warn('background media save failed',err);
  }finally{
    try{v.pause();v.removeAttribute('src');v.load();}catch(e){}
    URL.revokeObjectURL(url);
    if(version===sourceJobVersion(job.sourceId)){
      await refreshSourceStorage(job.sourceId,version,incarnation).catch(()=>{});
      await cleanupSourceOpfsIfComplete(job.sourceId,version,incarnation).catch(()=>{});
    }
  }
}
function enqueueBackgroundJobs(jobs){
  const pending=[];
  for(const job of jobs||[]){
    if(!job?.sourceId||!job.targets?.some(target=>target.needImage||target.needReplay))continue;
    const name=opfsFileName(job.sourceId,job.incarnation);
    if(queuedSourceJobs.has(name))continue;
    job.version=job.version??sourceJobVersion(job.sourceId);
    queuedSourceJobs.set(name,job);
    pending.push({name,job});
  }
  if(!pending.length)return;
  const release=({name,job})=>{if(queuedSourceJobs.get(name)===job)queuedSourceJobs.delete(name);};
  backgroundQueue=backgroundQueue.then(async()=>{
    for(const entry of pending){
      try{await runBackgroundMediaJob(entry.job);}
      finally{release(entry);}
    }
    await renderDeck().catch(()=>{});
  }).catch(err=>{
    pending.forEach(release);
    console.warn('background media queue failed',err);
  });
}

window.__memoryDeckReplayFile=async sourceId=>{
  const live=liveReplaySourceFiles.get(sourceId);
  if(!live)return null;
  const src=await sourceRecord(sourceId).catch(err=>{
    console.warn('replay source lookup failed',err);
    return null;
  });
  return sourceMatches(src,live.incarnation)?live.file:null;
};
const replayJobs=new Map();
window.__memoryDeckEnsureReplay=async(candidateId,sourceId,targetTime)=>{
  if(!candidateId||!sourceId)return null;
  const source=await sourceRecord(sourceId);
  if(!source)return window.__memoryDeckLoadReplay(candidateId);
  const key=JSON.stringify([sourceId,candidateId,source.sourceIncarnation??null]);
  if(replayJobs.has(key))return replayJobs.get(key);
  const work=ensureDeckReplay(candidateId,source,targetTime).finally(()=>{
    replayJobs.delete(key);
  });
  replayJobs.set(key,work);
  return work;
};
async function ensureDeckReplay(candidateId,source,targetTime){
  const sourceId=source.id;
  const saved=await window.__memoryDeckLoadReplay(candidateId);
  if(Array.isArray(saved?.frames)&&saved.frames.length>=2)return saved;
  const version=sourceJobVersion(sourceId);
  const incarnation=source.sourceIncarnation??null;
  const live=liveReplaySourceFiles.get(sourceId);
  const file=live&&(live.incarnation??null)===incarnation?live.file:await withSourceFileLock(sourceId,async()=>{
    const latest=await sourceRecord(sourceId);
    return sourceMatches(latest,incarnation)?getOpfsResumeFile(latest):null;
  });
  if(!file||version!==sourceJobVersion(sourceId))return saved;
  const v=document.createElement('video');
  v.muted=true;v.playsInline=true;v.preload='auto';
  const url=URL.createObjectURL(file);
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  if(!ctx){URL.revokeObjectURL(url);return saved;}
  try{
    v.src=url;v.load();
    await waitForMediaEvent(v,'loadedmetadata',10000);
    const replay=await captureReplayBurstBackground(v,canvas,ctx,targetTime);
    if(!Array.isArray(replay.frames)||replay.frames.length<2)return saved;
    // Do not delay export if persistence fails (for example because the user
    // has reached the browser's storage quota).
    if(version!==sourceJobVersion(sourceId)||!sourceMatches(await sourceRecord(sourceId),incarnation))return saved;
    try{
      if(await storeBackgroundReplay(sourceId,candidateId,replay,version,incarnation)){
        await refreshSourceStorage(sourceId,version,incarnation);
        await cleanupSourceOpfsIfComplete(sourceId,version,incarnation);
      }
    }catch(err){console.warn('replay cache save failed',err);}
    return replay;
  }catch(err){
    console.warn('on-demand slow replay capture failed',err);
    return saved;
  }finally{
    try{v.pause();v.removeAttribute('src');v.load();}catch(e){}
    URL.revokeObjectURL(url);
  }
}

window.__memoryDeckLoadReplay=async candidateId=>{
  if(!candidateId)return null;
  const db=await openDB();
  return new Promise((res,rej)=>{
    const r=db.transaction(REPLAY_STORE,'readonly').objectStore(REPLAY_STORE).get(candidateId);
    r.onsuccess=()=>res(r.result||null);
    r.onerror=()=>rej(r.error);
  });
};
async function extractOne(file,overallIndex,total,options={}){
  const job={id:options.resumeSourceId||null,version:options.version??sourceJobVersion(options.resumeSourceId),epoch:deckJobEpoch,incarnation:options.incarnation};
  const v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';
  const canvas=document.createElement('canvas'),small=document.createElement('canvas');small.width=small.height=28;
  const cx=canvas.getContext('2d',{willReadFrequently:true}),smallCtx=small.getContext('2d',{willReadFrequently:true});
  const url=URL.createObjectURL(file);
  try{
    await waitUntilVisible();checkSourceJob(job.id,job.version,job.epoch);
    progressText.textContent='動画 '+overallIndex+' / '+total+' を読み込んでいます…';
    v.src=url;v.load();await waitForMediaEvent(v,'loadedmetadata',10000);checkDeckVideo(v);
    const scale=Math.min(1,420/v.videoWidth);
    canvas.width=Math.max(2,Math.round(v.videoWidth*scale));canvas.height=Math.max(2,Math.round(v.videoHeight*scale));
    return await extractOneUsingVideo(file,overallIndex,total,options,job,v,canvas,cx,smallCtx);
  }catch(err){
    if(job.id)await recordAnalysisFailure(job.id,job.version,err,job.incarnation).catch(failure=>{
      if(job.version===sourceJobVersion(job.id))analysisLocalBlocked.set(job.id,job.version);
      console.warn('analysis failure state could not be saved',failure);
    });
    throw err;
  }finally{
    try{v.pause();v.removeAttribute('src');v.load();}catch(e){}
    URL.revokeObjectURL(url);
  }
}
async function extractOneUsingVideo(file,overallIndex,total,options,job,v,canvas,cx,smallCtx){
  const duration=v.duration;
  const resumeById=options.resumeSourceId
    ? (await getAll(SOURCE_STORE)).find(x=>x.id===options.resumeSourceId)||null
    : null;
  if(options.resumeSourceId&&!sourceMatches(resumeById,job.incarnation))throw deckJobError('cancelled','動画は削除されました');
  checkSourceJob(job.id,job.version,job.epoch);
  const fingerprint=resumeById?.fingerprint||hashString([file.name,file.size,file.lastModified,Math.round(duration*1000)].join('|'));
  const existing=resumeById||await existingSource(fingerprint);
  let resumeAnalysisSource=null;
  if(existing){
    const existingVersion=sourceJobVersion(existing.id),incarnation=existing.sourceIncarnation??null;
    const own=await framesForSource(existing.id);
    checkSourceJob(existing.id,existingVersion,job.epoch);
    if(!sourceMatches(await sourceRecord(existing.id),incarnation))throw deckJobError('cancelled','動画は削除されました');
    if(!own.length&&existing.analysisPending){
      resumeAnalysisSource=existing;
      job.id=existing.id;job.version=options.version??sourceJobVersion(existing.id);
      job.incarnation=incarnation;
    }else{
      const pending=pendingTargetsFromFrames(own);
      if(pending.length&&!options.skipResumeCopy)persistSourceFileForResume(file,existing.id,incarnation).catch(()=>{});
      return {
        duplicate:true,name:file.name,count:0,sourceId:existing.id,incarnation,
        backgroundJob:pending.length?{file,sourceId:existing.id,targets:pending,version:existingVersion,incarnation}:null
      };
    }
  }
  const before=await stats();
  const sourceId=resumeAnalysisSource?.id||('s'+Date.now().toString(36)+hashString(fingerprint+Math.random()));
  job.id=sourceId;job.version=options.version??sourceJobVersion(sourceId);
  job.incarnation=resumeAnalysisSource?.sourceIncarnation??null;
  if(!options.skipResumeCopy)analysisLocalBlocked.delete(sourceId);
  checkSourceJob(sourceId,job.version,job.epoch);
  const room=Math.max(0,MAX_FRAMES-before.count);
  if(!room)throw deckJobError('frames','思い出デッキは最大'+MAX_FRAMES+'個です');
  if(await effectiveByteLimit(before.bytes)<=before.bytes)throw deckJobError('quota','デッキの保存容量が上限に達しています');
  const provisional={
    id:sourceId,fingerprint,
    fileName:resumeAnalysisSource?.fileName||file.name,
    fileSize:Number(resumeAnalysisSource?.fileSize)||file.size,
    lastModified:Number(resumeAnalysisSource?.lastModified)||file.lastModified,
    duration,addedAt:Number(resumeAnalysisSource?.addedAt)||Date.now(),candidateCount:0,storageBytes:0,
    analysisPending:true,analysisResuming:!!options.skipResumeCopy,
    analysisRetryCount:options.skipResumeCopy?Number(resumeAnalysisSource?.analysisRetryCount)||0:0,analysisRetryBlocked:null,analysisRetryAfter:0,
    opfsName:opfsFileName(sourceId,job.incarnation),opfsReady:!!resumeAnalysisSource?.opfsReady,
    opfsWriting:!!resumeAnalysisSource?.opfsWriting,resumeNeedsFile:false
  };
  await saveSourceAndFrames(provisional,[],[],job,!resumeAnalysisSource);
  if(!options.skipResumeCopy)persistSourceFileForResume(file,sourceId,job.incarnation).catch(()=>{});
  const target=Math.min(deckTargetCount(duration),room);
  const sampleCount=Math.min(70,Math.max(target*4,Math.ceil(duration*2.2)));
  const start=Math.min(.12,duration*.02),end=Math.max(start,duration-.06);
  const candidates=[];
  let lastSampleFailure=null;
  for(let i=0;i<sampleCount;i++){
    await waitUntilVisible();
    const t=start+(end-start)*(sampleCount===1?0:i/(sampleCount-1));
    progressText.textContent='動画 '+overallIndex+' / '+total+' ・ 一瞬を探しています '+(i+1)+' / '+sampleCount;
    progressBar.style.width=(5+80*((overallIndex-1)+(i+1)/sampleCount)/total)+'%';
    checkSourceJob(sourceId,job.version,job.epoch);
    if(!sourceMatches(await sourceRecord(sourceId),job.incarnation))throw deckJobError('cancelled','動画は削除されました');
    try{
      const c=await captureAnalysisCandidate(v,canvas,cx,smallCtx,t);
      if(isUsableCandidate(c))candidates.push(c);
    }catch(err){
      if(analysisFailureKind(err)!=='temporary')throw err;
      lastSampleFailure=err;
    }
  }
  const deduped=[];
  for(const c of candidates){
    const prev=deduped[deduped.length-1];
    if(prev&&dist(c.desc,prev.desc)<3.2)continue;
    deduped.push(c);
  }
  const picked=selectDiverseMoments(deduped.length?deduped:candidates,target);
  if(!picked.length){
    // Do not classify a transient seek failure as permanent corruption.
    if(lastSampleFailure)throw lastSampleFailure;
    throw deckJobError('invalid','保存できる一瞬を見つけられませんでした');
  }
  const details=computeAppealDetails(picked);
  const source={
    ...provisional,
    analysisPending:false,analysisResuming:false,analysisRetryCount:0,analysisRetryBlocked:null,analysisRetryAfter:0,analysisCompletedAt:Date.now()
  };
  const frames=[];
  let bytes=before.bytes;
  const byteLimit=await effectiveByteLimit(before.bytes);
  const analysisWidth=canvas.width;
  const analysisHeight=canvas.height;
  for(let i=0;i<picked.length;i++){
    const p=picked[i];
    progressText.textContent='動画 '+overallIndex+' / '+total+' ・ ルーレットを準備しています '+(i+1)+' / '+picked.length;
    const imageData=p.dataUrl;
    const imageSize=approxDataUrlBytes(imageData);
    if(bytes+imageSize>byteLimit)break;
    const d=details[i]||{};
    const candidateId=sourceId+'-'+String(i).padStart(3,'0');
    const timing=replayTiming(p.time,duration);
    frames.push({
      id:candidateId,sourceVideoId:sourceId,timestamp:p.time,
      imageData,width:analysisWidth,height:analysisHeight,imageSize,createdAt:Date.now(),imagePending:true,
      replayMode:timing.mode,replaySpan:0,replaySize:0,
      replayWidth:0,replayHeight:0,replayFrameCount:0,
      replayQuality:REPLAY_QUALITY,replayEdge:REPLAY_EDGE,replayPending:true,
      clarity:d.clarityScore??null,rarity:d.rarityScore??null,change:d.changeScore??null,featureScore:d.score??null
    });
    bytes+=imageSize;
  }
  if(!frames.length)throw deckJobError('quota','デッキの保存容量が上限に達しています');
  source.candidateCount=frames.length;
  const thumb=await makeSourceThumbnail(frames[0]?.imageData).catch(()=>null);
  if(thumb){
    source.thumbnailData=thumb.dataUrl;
    source.thumbnailSize=thumb.size;
    source.thumbnailWidth=thumb.width;
    source.thumbnailHeight=thumb.height;
  }
  source.storageBytes=frames.reduce((n,x)=>n+(Number(x.imageSize)||0),0)+(Number(source.thumbnailSize)||0);
  source.imagePending=frames.length;
  source.imageReadyCount=0;
  source.replayPending=frames.length;
  source.replayReadyCount=0;
  source.replaySpec={edge:REPLAY_EDGE,frames:REPLAY_FRAME_COUNT,quality:REPLAY_QUALITY,seconds:REPLAY_SECONDS};
  await saveSourceAndFrames(source,frames,[],job);
  checkSourceJob(sourceId,job.version,job.epoch);
  patchSourceProgressState(sourceId,source);
  return {
    duplicate:false,name:file.name,count:frames.length,sourceId,incarnation:job.incarnation,
    backgroundJob:{
      file,sourceId,version:job.version,incarnation:job.incarnation,
      targets:frames.map(x=>({id:x.id,time:x.timestamp,imageSize:x.imageSize,needImage:true,needReplay:true}))
    }
  };
}
async function requestPersistence(){
  if(!navigator.storage?.persist)return false;
  try{return await navigator.storage.persist();}catch(e){return false;}
}
window.__memoryDeckIsBusy=()=>deckTransferBusy||deckClearInProgress||processing||analysisResumeSourceIds.size>0;
window.__memoryDeckHandleFiles=async(files,options={})=>{
  if(window.__memoryDeckIsBusy())throw new Error('別の動画分析またはバックアップ・復元が実行中です');
  if(!files?.length)return [];
  processing=true;
  fileInput.disabled=true;
  deckDrawBtn.disabled=true;
  progressWrap.style.display='block';
  previewSection.style.display='none';
  progressBar.style.width='3%';
  let added=0,duplicates=0,failed=0;
  const errors=[];
  if(!options.gifOnly)liveReplaySourceFiles.clear();
  const batchSourceIds=[];
  const backgroundJobs=[],batchEpoch=deckJobEpoch;
  try{
    for(let i=0;i<files.length;i++){
      if(batchEpoch!==deckJobEpoch)break;
      try{
        const r=await extractOne(files[i],i+1,files.length);
        if(batchEpoch!==deckJobEpoch)break;
        if(r.sourceId&&sourceMatches(await sourceRecord(r.sourceId),r.incarnation)){
          batchSourceIds.push(r.sourceId);
          // A fresh (or duplicate) video remains readable for smooth MP4 export.
          liveReplaySourceFiles.set(r.sourceId,{file:files[i],incarnation:r.incarnation});
        }
        if(r.backgroundJob&&batchSourceIds.includes(r.sourceId))backgroundJobs.push(r.backgroundJob);
        if(r.duplicate)duplicates++;else added+=r.count;
      }catch(e){
        failed++;
        errors.push({name:files[i].name,error:e});
      }
    }
    if(batchEpoch!==deckJobEpoch)return [];
    for(let i=batchSourceIds.length-1;i>=0;i--){
      const id=batchSourceIds[i];
      if(!sourceMatches(await sourceRecord(id),liveReplaySourceFiles.get(id)?.incarnation))batchSourceIds.splice(i,1);
    }
    requestPersistence().catch(()=>{});
    // Both entry points save into the same deckSources/deckFrames stores.
    // Only the roulette entry point may change its selected video IDs.
    // GIF imports must not modify in-memory or persisted roulette selections.
    if(batchSourceIds.length&&!options.gifOnly){
      selectedSourceIds.clear();
      batchSourceIds.forEach(id=>selectedSourceIds.add(id));
      selectionLoaded=true;
      await saveSelectedSources();
    }
    progressBar.style.width='100%';
    let msg=options.gifOnly
      ? added+'個のコマを準備しました。GIFの動画一覧から選べます。'
      : added+'個の一瞬を準備しました。ルーレットはすぐに始められます。';
    if(duplicates)msg+=' '+duplicates+'本は追加済みのためスキップしました。';
    if(failed)msg+=' '+failed+'本は処理できませんでした。';
    // Optional quality/replay enhancement work continues silently in the background.
    progressText.textContent=msg;
    const standalone=window.matchMedia?.('(display-mode: standalone)')?.matches||navigator.standalone===true;
    let notice=msg;
    if(added&&!standalone){
      try{
        if(!localStorage.getItem('memory-deck-home-hint-v1')){
          notice+=' 継続して使う場合は、ホーム画面への追加とデッキのバックアップがおすすめです。';
          localStorage.setItem('memory-deck-home-hint-v1','1');
        }
      }catch(e){}
    }
    if(errors.length){
      window.MemoryI18n.setMessage(deckNotice, '{0}', () => errors.map(({name,error}) =>
        name + ': ' + window.MemoryI18n.errorDetail(error)).join(' / ') +
        (notice===msg?'':window.MemoryI18n.translate(notice.slice(msg.length))));
    }else window.MemoryI18n.setText(deckNotice,notice);
    deckNotice.className='note deckNotice '+(failed?'warn':'ok');
    if(batchSourceIds.length&&!options.gifOnly){
      const creation=await buildDeckCreation(batchSourceIds);
      if(creation){
        window.__memoryNavigate?.('play');
        currentCreation=null;
        preparePlay(creation);
        if(typeof persistCreation==='function'){
          persistCreation(creation).catch(e=>console.error('roulette history save failed',e));
        }
      }
    }
    enqueueBackgroundJobs(backgroundJobs);
    renderDeck().catch(()=>{});
    if(options.gifOnly&&!batchSourceIds.length&&errors.length)throw errors[0].error;
    return batchSourceIds;
  }finally{
    processing=false;
    fileInput.disabled=false;
    fileInput.value='';
    renderDeck().catch(()=>{});
    resumeInterruptedAnalyses().catch(console.warn);
  }
};

function nextDeckDraw(saved,ids,allIds){
  const valid=new Set(allIds);
  const selected=new Set(ids.filter(id=>valid.has(id)));
  if(!selected.size)return null;
  const storedUniverse=Array.isArray(saved?.universeIds)?saved.universeIds:[];
  const storedRemaining=Array.isArray(saved?.remainingIds)?saved.remainingIds:[];
  const known=new Set(storedUniverse.filter(id=>valid.has(id)));
  const fresh=[...selected].filter(id=>!known.has(id));
  const remainingIds=[...new Set(storedRemaining.filter(id=>known.has(id)))];
  remainingIds.push(...shuffle(fresh));
  fresh.forEach(id=>known.add(id));
  let cycle=Number.isSafeInteger(saved?.cycle)&&saved.cycle>=1?saved.cycle:1;
  if(!remainingIds.some(id=>selected.has(id))){
    remainingIds.push(...shuffle([...selected]));
    cycle++;
  }
  const index=remainingIds.findIndex(id=>selected.has(id));
  const [id]=remainingIds.splice(index,1);
  return {id,state:{universeIds:[...known],remainingIds,cycle}};
}
window.__memoryDeckIsLiveCreation=creation=>liveDeckCreations.has(creation);
window.__memoryDeckDetachHistoryPlayback=creation=>liveDeckCreations.delete(creation);
window.__memoryDeckResolveStop=async(creation,isCurrent)=>{
  if(!liveDeckCreations.has(creation))return undefined;
  return withDeckMutation(async()=>{
    if(!isCurrent())return undefined;
    const db=await openDB();
    return new Promise((resolve,reject)=>{
      let index;
      const tx=db.transaction([FRAME_STORE,META_STORE],'readwrite');
      const meta=tx.objectStore(META_STORE);
      const frameKeys=tx.objectStore(FRAME_STORE).getAllKeys();
      const saved=meta.get('drawState');
      let pending=2;
      const draw=()=>{
        if(--pending||!isCurrent())return;
        const next=nextDeckDraw(saved.result?.value,creation.deckCandidateIds,frameKeys.result);
        if(!next){index=null;return;}
        index=creation.deckCandidateIds.indexOf(next.id);
        meta.put({key:'drawState',value:next.state,updatedAt:Date.now()});
      };
      saved.onsuccess=frameKeys.onsuccess=draw;
      tx.oncomplete=()=>resolve(index);
      tx.onerror=()=>reject(tx.error);
      tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
    });
  });
};
async function buildDeckCreation(sourceIds){
  const wanted=[...new Set(sourceIds||[])];
  if(!wanted.length)return null;
  const [frameGroups,sources]=await Promise.all([
    Promise.all(wanted.map(id=>framesForSource(id))),
    getAll(SOURCE_STORE)
  ]);
  const frames=frameGroups.flat().filter(frame=>frame.imageData);
  if(!frames.length)return null;
  const sourceNames=new Map(sources.map(x=>[x.id,sourceDisplayName(x)]));
  const ids=frames.map(x=>x.id);
  const mode=modeName();
  const selectedNames=[...new Set(frames.map(x=>sourceNames.get(x.sourceVideoId)||'動画'))];
  const hasPortrait=frames.some(x=>(Number(x.height)||0)>(Number(x.width)||0)*1.12);
  const allLandscape=frames.every(x=>(Number(x.width)||0)>(Number(x.height)||0)*1.12);
  const creation={
    id:'deck-'+Date.now(),
    title:selectedNames.length===1?selectedNames[0]:(selectedNames.length+'本の思い出おみくじ'),
    createdAt:Date.now(),updatedAt:Date.now(),sourceKey:null,mode,deckMode:true,storageFormat:'deck-ref-v1',
    frames:frames.map(x=>x.imageData),
    fortunes:mode==='omikuji'?frames.map(()=>drawFortune()):[],
    times:frames.map(x=>x.timestamp),
    appeal:frames.map(x=>({score:x.featureScore,clarityScore:x.clarity,rarityScore:x.rarity,changeScore:x.change})),
    deckCandidateIds:ids,
    deckSourceIds:frames.map(x=>x.sourceVideoId),
    deckSourceNames:frames.map(x=>sourceNames.get(x.sourceVideoId)||'動画'),
    deckReplayModes:frames.map(x=>x.replayMode||null),
    deckReplaySpans:frames.map(x=>Number(x.replaySpan)||0),
    deckPreferPortrait:hasPortrait,
    deckAllLandscape:allLandscape
  };
  liveDeckCreations.add(creation);
  return creation;
}
deckDrawBtn.addEventListener('click',async()=>{
  if(processing||deckStartInProgress)return;
  unlockAudio();
  deckStartInProgress=true;
  deckDrawBtn.disabled=true;
  const view=document.body.dataset.appView;
  try{
    const creation=await buildDeckCreation([...selectedSourceIds]);
    if(!creation||document.body.dataset.appView!==view)return;
    try{await persistCreation(creation);}catch(e){console.error('roulette history save failed',e);}
    if(document.body.dataset.appView!==view)return;
    currentCreation=null;
    preparePlay(creation);
  }finally{
    deckStartInProgress=false;
    updateSelectionStatus(lastDeckSources);
  }
});
deckAddBtn?.addEventListener('click',()=>{
  if(fileInput.disabled||window.__memoryDeckIsBusy()){
    alert('別の動画分析またはバックアップ・復元が実行中です');return;
  }
  fileInput.value='';
  fileInput.click();
});
deckManageBtn?.addEventListener('click',()=>{
  if(!deckManage)return;
  deckManage.hidden=!deckManage.hidden;
  deckManageBtn.textContent=deckManage.hidden?'保存データを管理':'管理を閉じる';
});
deckLibraryManageBtn?.addEventListener('click',()=>{
  libraryManageMode=!libraryManageMode;
  syncLibraryManageMode();
});
function backupDateStamp(){
  const d=new Date(),pad=n=>String(n).padStart(2,'0');
  return d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate());
}
async function storeKeys(store){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readonly');
    tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
    const r=tx.objectStore(store).getAllKeys();
    r.onsuccess=()=>res(r.result||[]);
    r.onerror=()=>rej(r.error);
  });
}
async function storeValue(store,key){
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readonly');
    tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
    const r=tx.objectStore(store).get(key);
    r.onsuccess=()=>res(r.result||null);
    r.onerror=()=>rej(r.error);
  });
}
async function backupWriter(filename){
  if(typeof window.showSaveFilePicker==='function'){
    try{
      const handle=await window.showSaveFilePicker({
        suggestedName:filename,
        types:[{description:'思い出ルーレットおみくじ バックアップ',accept:{'application/x-ndjson':['.mmrbackup']}}]
      });
      const writable=await handle.createWritable();
      return {
        async write(text){await writable.write(text);},
        async close(){await writable.close();},
        async abort(){await writable.abort();},
        direct:true
      };
    }catch(e){
      if(e?.name==='AbortError')throw e;
      console.warn('direct backup writer unavailable; using download fallback',e);
    }
  }
  const root=await opfsRoot();
  if(root){
    const tempName='memory-moments-backup-export-'+Date.now()+'-'+Math.random().toString(36).slice(2)+'.mmrbackup';
    try{
      const handle=await root.getFileHandle(tempName,{create:true});
      const writable=await handle.createWritable();
      return {
        async write(text){await writable.write(text);},
        async close(){
          await writable.close();
          const file=await handle.getFile();
          const url=URL.createObjectURL(file);
          const a=document.createElement('a');
          a.href=url;a.download=filename;
          document.body.appendChild(a);a.click();a.remove();
          setTimeout(()=>{
            URL.revokeObjectURL(url);
            root.removeEntry(tempName).catch(()=>{});
          },120000);
        },
        async abort(){try{await writable.abort();}finally{await root.removeEntry(tempName).catch(()=>{});}},
        direct:false
      };
    }catch(e){
      await root.removeEntry(tempName).catch(()=>{});
      console.warn('OPFS backup staging unavailable; using memory fallback',e);
    }
  }
  const parts=[];
  return {
    async write(text){parts.push(text);},
    async close(){
      const blob=new Blob(parts,{type:'application/x-ndjson'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url;a.download=filename;
      document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    },
    async abort(){parts.length=0;},
    direct:false
  };
}
// Both export and restore use one lock. No cross-tab exclusion is assumed when
// Web Locks is absent; the final IDB snapshot check is still required.
let deckTransferBusy=false,deckTransferResumeDeferred=false;
const activeDeckMutations=new Set();
let deckTransferRelease=null;
async function waitForDeckTransfer(){
  while(deckTransferBusy&&deckTransferRelease)await deckTransferRelease.promise;
}
async function withDeckMutation(operation){
  // Never wait for a source-file lock from inside a deck mutation. If both
  // locks are needed, acquire the source-file lock first.
  // Do not insert an await between the idle check and admission to the drain set.
  while(deckTransferBusy&&deckTransferRelease)await deckTransferRelease.promise;
  const work=Promise.resolve().then(()=>navigator.locks?.request
    ?navigator.locks.request(RESTORE_LOCK,{mode:'shared'},operation):operation());
  activeDeckMutations.add(work);
  try{return await work;}finally{activeDeckMutations.delete(work);}
}
async function withDeckTransfer(operation){
  if(deckTransferBusy)throw new Error('バックアップまたは復元が実行中です');
  if(typeof processing!=='undefined'&&processing)throw new Error('動画分析中です。完了してから再試行してください');
  deckTransferBusy=true;
  let release;
  deckTransferRelease={promise:new Promise(resolve=>{release=resolve;})};
  try{
    await Promise.allSettled([...activeDeckMutations]);
    if(navigator.locks?.request)return await navigator.locks.request(RESTORE_LOCK,{ifAvailable:true},lock=>{
      if(!lock)throw new Error('別のタブでバックアップまたは復元が実行中です');
      return operation(true);
    });
    return await operation(false);
  }finally{
    deckTransferBusy=false;
    deckTransferRelease=null;release();
    if(deckTransferResumeDeferred){
      deckTransferResumeDeferred=false;
      resumeInterruptedAnalyses().catch(err=>console.warn('analysis resume failed',err));
      resumePendingBackgroundWork().catch(err=>console.warn('background resume failed',err));
    }
  }
}
// Synchronous SHA-256, using bounded UTF-8 chunks. No secure-context API is
// required, and no pending digest retains records during the IDB cursor scan.
const BACKUP_SHA256_K=new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);
function backupDigest(text){
  const h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const w=new Uint32Array(64),tail=new Uint8Array(64),encoder=new TextEncoder();
  const rot=(x,n)=>(x>>>n)|(x<<(32-n));
  let used=0,total=0;
  const block=(bytes,offset)=>{
    for(let i=0;i<16;i++){const j=offset+i*4;w[i]=(bytes[j]<<24)|(bytes[j+1]<<16)|(bytes[j+2]<<8)|bytes[j+3];}
    for(let i=16;i<64;i++){
      const x=w[i-15],y=w[i-2];
      w[i]=(w[i-16]+(rot(x,7)^rot(x,18)^(x>>>3))+w[i-7]+(rot(y,17)^rot(y,19)^(y>>>10)))>>>0;
    }
    let [a,b,c,d,e,f,g,z]=h;
    for(let i=0;i<64;i++){
      const t1=(z+(rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+BACKUP_SHA256_K[i]+w[i])>>>0;
      const t2=((rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c)))>>>0;
      z=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=z;
  };
  for(let start=0;start<text.length;){
    let end=Math.min(start+16384,text.length);
    // Keep valid surrogate pairs together across UTF-8 encoding chunks.
    if(end<text.length&&text.charCodeAt(end-1)>=0xd800&&text.charCodeAt(end-1)<=0xdbff&&text.charCodeAt(end)>=0xdc00&&text.charCodeAt(end)<=0xdfff)end--;
    const bytes=encoder.encode(text.slice(start,end));start=end;total+=bytes.length;
    let offset=0;
    if(used){const n=Math.min(64-used,bytes.length);tail.set(bytes.subarray(0,n),used);used+=n;offset=n;if(used===64){block(tail,0);used=0;}}
    for(;offset+64<=bytes.length;offset+=64)block(bytes,offset);
    if(offset<bytes.length){tail.set(bytes.subarray(offset),used);used+=bytes.length-offset;}
  }
  tail[used++]=0x80;tail.fill(0,used);
  if(used>56){block(tail,0);tail.fill(0);}
  const view=new DataView(tail.buffer),bits=total*8;
  view.setUint32(56,Math.floor(bits/0x100000000));view.setUint32(60,bits>>>0);
  block(tail,0);
  return Array.from(h,x=>x.toString(16).padStart(8,'0')).join('');
}
window.__memoryBackupDigest=backupDigest;
const backupStores=()=>[SOURCE_STORE,FRAME_STORE,REPLAY_STORE];
const backupRecordKey=(store,id)=>JSON.stringify([store,id]);
async function verifyBackupSnapshot(expected,metadata){
  const db=await openDB();
  let failed=null,seen=0;
  await new Promise((resolve,reject)=>{
    const tx=db.transaction([...backupStores(),META_STORE],'readonly');
    const abort=error=>{failed=error;try{tx.abort();}catch(e){reject(error);}};
    for(const store of backupStores()){
      const request=tx.objectStore(store).openCursor();
      request.onsuccess=()=>{
        try{
          const c=request.result;if(!c)return;
          const key=backupRecordKey(store,c.primaryKey);
          if(!expected.has(key))throw new Error('バックアップ中にデータが変更されました');
          // Finish and release each record before requesting the next one.
          if(backupDigest(JSON.stringify(c.value))!==expected.get(key))throw new Error('バックアップ中にデータが変更されました');
          seen++;c.continue();
        }catch(error){abort(error);}
      };
    }
    for(const [key,value] of metadata){
      const request=tx.objectStore(META_STORE).get(key);
      request.onsuccess=()=>{if(JSON.stringify(request.result||null)!==JSON.stringify(value))abort(new Error('バックアップ中に設定が変更されました'));};
    }
    tx.oncomplete=resolve;tx.onerror=()=>reject(failed||tx.error);tx.onabort=()=>reject(failed||tx.error||new Error('IndexedDB transaction aborted'));
  });
  if(seen!==expected.size)throw new Error('バックアップ中にデータが変更されました');
}
async function backupDeck(){
  try{await withDeckTransfer(async()=>{
    const [sourceKeys,frameKeys,replayKeys,drawRecord,selectionRecord]=await Promise.all([
      storeKeys(SOURCE_STORE),storeKeys(FRAME_STORE),storeKeys(REPLAY_STORE),storeValue(META_STORE,'drawState'),storeValue(META_STORE,'selectedSourceIds')
    ]);
    if(!frameKeys.length){alert('バックアップする思い出デッキがありません。');return;}
    const metadata=new Map([['drawState',drawRecord],['selectedSourceIds',selectionRecord]]);
    const expected=new Map(),sourceIds=new Set(sourceKeys.map(String)),frameIds=new Set(frameKeys.map(String));
    let writer;
    try{writer=await backupWriter('memory-moments-deck-'+backupDateStamp()+'.mmrbackup');}
    catch(e){if(e?.name==='AbortError')return;throw e;}
    let committed=false,done=0;
    try{
      const total=sourceKeys.length+frameKeys.length+replayKeys.length;
      const header={format:'memory-moments-roulette-deck-stream',version:4,exportedAt:new Date().toISOString(),
        drawState:drawRecord?.value??null,selectedSourceIds:selectionRecord?.value??[...selectedSourceIds],
        counts:{sources:sourceKeys.length,frames:frameKeys.length,replays:replayKeys.length}};
      await writer.write(JSON.stringify(header)+'\n');
      for(const [store,type,keys] of [[SOURCE_STORE,'source',sourceKeys],[FRAME_STORE,'frame',frameKeys],[REPLAY_STORE,'replay',replayKeys]]){
        for(const key of keys){
          const value=await storeValue(store,key);
          if(!value||String(value.id)!==String(key)||type==='frame'&&!sourceIds.has(String(value.sourceVideoId))||type==='replay'&&!frameIds.has(String(key)))
            throw new Error('バックアップの参照または件数が一致しません');
          const serialized=JSON.stringify(value);
          expected.set(backupRecordKey(store,key),backupDigest(serialized));
          await writer.write('{"type":'+JSON.stringify(type)+',"data":'+serialized+'}\n');
          done++;
          if(deckNotice&&done%10===0){deckNotice.textContent='バックアップを書き出しています… '+done+' / '+total;deckNotice.className='note deckNotice';}
        }
      }
      await verifyBackupSnapshot(expected,metadata);
      await writer.write(JSON.stringify({type:'end'})+'\n');
      await writer.close();committed=true;
      if(deckNotice){deckNotice.textContent='バックアップを書き出しました。';deckNotice.className='note deckNotice ok';}
    }finally{
      if(!committed)await writer.abort().catch(error=>console.warn('backup cleanup failed',error));
    }
  });}catch(e){alert('バックアップできませんでした: '+(e?.message||e));}
}
async function validateBackupImage(data,allowMissing=false){
  if((data===null||data===undefined||data==='')&&allowMissing)return;
  if(typeof data!=='string'||!/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(data))
    throw new Error('バックアップに不正な画像があります');
  const img=new Image();img.src=data;
  try{await img.decode();if(!img.naturalWidth||!img.naturalHeight)throw new Error('empty');}
  catch(e){throw new Error('バックアップに破損した画像があります');}
}
async function validateBackupMediaFrame(frame){
  await validateBackupImage(frame.imageData);
  if(Array.isArray(frame.replayFrames))for(const image of frame.replayFrames)await validateBackupImage(image);
}
async function validateBackupReplay(replay){
  if(!Array.isArray(replay.frames))throw new Error('バックアップに不正なリプレイがあります');
  for(const image of replay.frames)await validateBackupImage(image);
}
function normalizeRestoreId(id){
  if((typeof id!=='string'&&typeof id!=='number')||!String(id)||typeof id==='number'&&!Number.isSafeInteger(id))throw new Error('バックアップに不正なIDがあります');
  return String(id);
}
function normalizeRestoreHeader(header){
  const state=header.drawState;
  if(state!=null){
    if(typeof state!=='object'||Array.isArray(state)||!Array.isArray(state.universeIds)||!Array.isArray(state.remainingIds))throw new Error('バックアップの抽選状態が不正です');
    header.drawState={universeIds:[...new Set(state.universeIds.map(normalizeRestoreId))],remainingIds:[...new Set(state.remainingIds.map(normalizeRestoreId))],cycle:Number.isSafeInteger(Number(state.cycle))&&Number(state.cycle)>0?Number(state.cycle):1};
    const universe=new Set(header.drawState.universeIds);
    header.drawState.remainingIds=header.drawState.remainingIds.filter(id=>universe.has(id));
  }
  if(header.selectedSourceIds!=null){
    if(!Array.isArray(header.selectedSourceIds))throw new Error('バックアップの選択状態が不正です');
    header.selectedSourceIds=[...new Set(header.selectedSourceIds.map(normalizeRestoreId))];
  }
  return header;
}
function normalizeRestoreRecord(record){
  if(!record||!['source','frame','replay'].includes(record.type))return record;
  const data=record.data;
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('バックアップ内に不正なレコードがあります');
  data.id=normalizeRestoreId(data.id);
  if(record.type==='frame')data.sourceVideoId=normalizeRestoreId(data.sourceVideoId);
  return record;
}
function restoreMediaBytes(declared,actual){return Math.max(Number.isFinite(Number(declared))&&Number(declared)>0?Number(declared):0,actual);}
function replayActualBytes(replay){return replay.frames.reduce((n,image)=>n+approxDataUrlBytes(image),0);}
async function restoreDeckLegacy(file,cleanupPrior){
  const payload=JSON.parse(await file.text());
  if(payload?.format!=='memory-moments-roulette-deck'||!Array.isArray(payload.sources)||!Array.isArray(payload.frames))throw new Error('対応する思い出デッキのバックアップではありません');
  // Match the historical additive restore contract: skip existing fingerprints
  // and their frames, and ignore replay records without an accepted frame.
  const cur=await stats(),existingFp=new Set(cur.sources.map(x=>x.fingerprint));
  const sources=[],sourceIds=new Set(),frames=[],frameIds=new Set(),replays=[],replayIds=new Set();
  for(const src of payload.sources){
    const id=normalizeRestoreId(src?.id);
    if(src.fingerprint&&existingFp.has(src.fingerprint))continue;
    sources.push({...src,id});sourceIds.add(id);
  }
  for(const fr of payload.frames){
    const id=normalizeRestoreId(fr?.id),sourceVideoId=normalizeRestoreId(fr?.sourceVideoId);
    if(!sourceIds.has(sourceVideoId))continue;
    const clean={...fr,id,sourceVideoId};delete clean.replayFrames;
    frames.push(clean);frameIds.add(id);
  }
  for(const replay of Array.isArray(payload.replays)?payload.replays:[]){
    const id=normalizeRestoreId(replay?.id);
    if(!frameIds.has(id))continue;
    replays.push({...replay,id});replayIds.add(id);
  }
  for(const fr of payload.frames){
    const id=normalizeRestoreId(fr?.id),sourceId=normalizeRestoreId(fr?.sourceVideoId);
    if(!sourceIds.has(sourceId)||!frameIds.has(id)||replayIds.has(id)||!Array.isArray(fr.replayFrames))continue;
    const images=fr.replayFrames;
    replays.push({id,frames:images,mode:fr.replayMode||'forward',span:Number(fr.replaySpan)||REPLAY_SECONDS,
      width:fr.replayWidth||0,height:fr.replayHeight||0,frameCount:images.length,quality:fr.replayQuality||REPLAY_QUALITY,
      edge:fr.replayEdge||REPLAY_EDGE,size:images.reduce((n,x)=>n+approxDataUrlBytes(x),0),createdAt:fr.createdAt||Date.now()});
    replayIds.add(id);
  }
  const header=normalizeRestoreHeader({format:'memory-moments-roulette-deck-stream',version:4,drawState:payload.drawState,selectedSourceIds:payload.selectedSourceIds,
    counts:{sources:sources.length,frames:frames.length,replays:replays.length}});
  // Replayable record supplier: reference the already parsed data rather than
  // serializing another complete copy of the legacy backup into a Blob.
  const readRecords=async onRecord=>{
    await onRecord(header);
    for(const [type,values] of [['source',sources],['frame',frames],['replay',replays]])for(const data of values)await onRecord({type,data});
    await onRecord({type:'end'});
  };
  return restoreDeckStreamLocked(readRecords,cleanupPrior,cur);
}
async function readNdjson(file,onRecord){
  const reader=file.stream().getReader();
  const decoder=new TextDecoder();
  let buf='';
  try{
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    buf+=decoder.decode(value,{stream:true});
    let nl;
    while((nl=buf.indexOf('\n'))>=0){
      const line=buf.slice(0,nl).trim();
      buf=buf.slice(nl+1);
      if(line)await onRecord(JSON.parse(line));
    }
  }
  buf+=decoder.decode();
  const last=buf.trim();
  if(last)await onRecord(JSON.parse(last));
  }catch(error){try{await reader.cancel(error);}catch(e){}throw error;}
  finally{reader.releaseLock();}
}
// Validate an entire stream backup before writing any IndexedDB records.
// A truncated, duplicated, out-of-order, or missing-end export must not
// partially replace the user's existing photos or replay frames.
async function validateStreamBackup(readRecords){
  let header=null,ended=false,phase=0;
  const counts={sources:0,frames:0,replays:0};
  const sources=new Map(),frames=new Map(),replays=new Map(),fingerprints=new Set();
  await readRecords(async record=>{
    if(!header){
      if(record?.format!=='memory-moments-roulette-deck-stream'||Number(record.version)!==4)
        throw new Error('対応するストリーム形式のバックアップではありません');
      const expected=record.counts;
      if(!expected||!['sources','frames','replays'].every(key=>
        Number.isSafeInteger(expected[key])&&expected[key]>=0))
        throw new Error('バックアップの件数情報が不正です');
      header=normalizeRestoreHeader(record);
      return;
    }
    if(ended)throw new Error('バックアップの終端後に余分なデータがあります');
    if(record?.type==='end'){ended=true;return;}
    normalizeRestoreRecord(record);
    const type=record?.type,data=record?.data;
    if(!data||typeof data!=='object'||Array.isArray(data))
      throw new Error('バックアップ内に不正なレコードがあります');
    if(type==='source'){
      if(phase>0)throw new Error('バックアップのレコード順序が不正です');
      if(!data.id||sources.has(String(data.id)))
        throw new Error('バックアップに重複・不正な動画IDがあります');
      if(data.fingerprint!=null&&data.fingerprint!==''){
        if(typeof data.fingerprint!=='string'||fingerprints.has(data.fingerprint))throw new Error('バックアップに重複・不正な動画指紋があります');
        fingerprints.add(data.fingerprint);
      }
      if(data.thumbnailData){
        if(typeof data.thumbnailData!=='string'||!/^data:image\/(?:jpeg|png|webp);base64,/i.test(data.thumbnailData))throw new Error('バックアップに不正なサムネイルがあります');
        await validateBackupImage(data.thumbnailData);
      }
      sources.set(String(data.id),data.fingerprint);
      counts.sources++;
    }else if(type==='frame'){
      if(phase>1)throw new Error('バックアップのレコード順序が不正です');
      phase=1;
      if(!data.id||!sources.has(String(data.sourceVideoId))||frames.has(String(data.id)))
        throw new Error('バックアップに重複・不正なフレームがあります');
      frames.set(String(data.id),String(data.sourceVideoId));
      counts.frames++;
    }else if(type==='replay'){
      phase=2;
      if(!data.id||!frames.has(String(data.id))||replays.has(String(data.id)))
        throw new Error('バックアップに重複・不正なリプレイがあります');
      await validateBackupReplay(data);
      replays.set(String(data.id),{size:restoreMediaBytes(data.size,replayActualBytes(data)),frameCount:data.frames.length});
      counts.replays++;
    }else{
      throw new Error('バックアップに不明なレコードがあります');
    }
    const key=type==='source'?'sources':type==='frame'?'frames':'replays';
    if(counts[key]>header.counts[key])
      throw new Error('バックアップのレコード件数が一致しません');
  });
  if(!header||!ended||!Object.keys(counts).every(key=>counts[key]===header.counts[key]))
    throw new Error('バックアップが途中で切れているか、件数が一致しません');
  // Verify frame image bytes after structural validation, before staging.
  await readRecords(async record=>{
    if(record?.type==='frame')await validateBackupMediaFrame(record.data);
    // Replay images were validated when their size was measured above.
  });
  return {sources,frames,replays};
}
const RESTORE_STAGE_PREFIX='restore-stage-v1:';
const RESTORE_LOCK='memory-moments-restore-v1';
async function cleanRestoreStages(prefix=RESTORE_STAGE_PREFIX){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(META_STORE,'readwrite');
    const range=IDBKeyRange.bound(prefix,prefix+'\uffff');
    const req=tx.objectStore(META_STORE).openKeyCursor(range);
    req.onsuccess=()=>{const c=req.result;if(c){tx.objectStore(META_STORE).delete(c.primaryKey);c.continue();}};
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('cleanup aborted'));
  });
}
// Rough structured-clone storage estimate without building a full serialized
// string or UTF-8 buffer. Browser quota enforcement remains authoritative.
function estimateStageBytes(value){
  if(value==null)return 8;
  if(typeof value==='string')return 16+(value.startsWith('data:image/')?value.length:3*value.length);
  if(typeof value!=='object')return 16;
  let bytes=32;
  if(Array.isArray(value)){for(const item of value)bytes+=8+estimateStageBytes(item);}
  else for(const key of Object.keys(value))bytes+=16+3*key.length+estimateStageBytes(value[key]);
  return bytes;
}
async function restoreDeckStreamLocked(readRecords,cleanupPrior,legacySnapshot=null){
  if(cleanupPrior)await cleanRestoreStages();
  const verified=await validateStreamBackup(readRecords);
  const cur=legacySnapshot||await stats();
  const existingFp=new Set(cur.sources.map(x=>x.fingerprint));
  const existingSourceIds=new Set(cur.sources.map(x=>String(x.id)));
  const existingFrameIds=new Set((await storeKeys(FRAME_STORE)).map(String));
  const existingReplayIds=new Set((await storeKeys(REPLAY_STORE)).map(String));
  const newSources=new Set();
  for(const [id,fingerprint] of verified.sources){
    if(fingerprint&&existingFp.has(fingerprint))continue;
    if(existingSourceIds.has(id))throw new Error('バックアップの動画IDが既存データと重複しています');
    newSources.add(id);
  }
  const newFrames=new Set();
  for(const [id,sourceId] of verified.frames){
    if(!newSources.has(sourceId))continue;
    if(existingFrameIds.has(id))throw new Error('バックアップのフレームIDが既存データと重複しています');
    newFrames.add(id);
  }
  for(const id of verified.replays.keys())if(newFrames.has(id)&&existingReplayIds.has(id))
    throw new Error('バックアップのリプレイIDが既存データと重複しています');
  const previousDrawState=await storeValue(META_STORE,'drawState');
  const previousSelectedState=await storeValue(META_STORE,'selectedSourceIds');
  const restoreLimit=await effectiveByteLimit(cur.bytes);
  const acceptedSources=new Map(),sourceStats=new Map(),acceptedFrameIds=new Set();
  // Estimate staging from actual accepted serialized records. IDB still enforces
  // its real quota, including implementation-specific overhead at commit.
  let stageBytes=0,stageLimit=Infinity;
  if(navigator.storage?.estimate){
    const estimate=await navigator.storage.estimate().catch(()=>null);
    if(estimate?.quota>0)stageLimit=Math.max(0,estimate.quota-(estimate.usage||0));
  }
  const prefix=RESTORE_STAGE_PREFIX+(crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2))+':';
  let header=null,count=cur.count,bytes=cur.bytes,added=0,readCount=0,seq=0,committed=false;
  const stage=async(store,value)=>{
    const entry={key:prefix+(seq++).toString().padStart(8,'0'),store,value};
    stageBytes+=estimateStageBytes(entry);
    if(stageBytes>stageLimit)throw new Error('保存容量の上限により、バックアップをすべて復元できません');
    const db=await openDB();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(META_STORE,'readwrite',{durability:'strict'});
      tx.objectStore(META_STORE).add(entry);
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('一時保存できませんでした'));
    });
  };
  try{
    await readRecords(async record=>{
      if(!header){header=normalizeRestoreHeader(record);return;}
      normalizeRestoreRecord(record);
      if(record.type==='source'){
        const src=record.data;if(!src?.id||src.fingerprint&&existingFp.has(src.fingerprint))return;
        const thumbnailSize=restoreMediaBytes(src.thumbnailSize,approxDataUrlBytes(src.thumbnailData));
        acceptedSources.set(src.id,{...src,thumbnailSize,analysisPending:false,analysisRetryCount:0});sourceStats.set(src.id,{count:0,bytes:thumbnailSize,hasPending:false});
      }else if(record.type==='frame'){
        const fr=record.data;if(!fr?.id||!acceptedSources.has(fr.sourceVideoId))return;
        const replay=verified.replays.get(fr.id);
        const imageBytes=restoreMediaBytes(fr.imageSize,approxDataUrlBytes(fr.imageData)),replayBytes=replay?.size||0;
        const st=sourceStats.get(fr.sourceVideoId),b=imageBytes+replayBytes+(st.count?0:st.bytes);
        if(count>=MAX_FRAMES||bytes+b>restoreLimit)throw new Error('保存容量またはフレーム数の上限により、バックアップをすべて復元できません');
        const clean={...fr,imageSize:imageBytes,replaySize:replayBytes,replayFrameCount:replay?.frameCount||0};delete clean.replayFrames;
        await stage(FRAME_STORE,clean);acceptedFrameIds.add(fr.id);
        st.count++;st.bytes+=imageBytes+replayBytes;
        st.hasPending=st.hasPending||!!fr.imagePending||!(Number(clean.replayFrameCount)>=2&&replayBytes>0);

        count++;bytes+=b;added++;
      }else if(record.type==='replay'){
        const replay=record.data;if(replay?.id&&acceptedFrameIds.has(replay.id)){const info=verified.replays.get(replay.id);await stage(REPLAY_STORE,{...replay,size:info.size,frameCount:info.frameCount});}
      }
      readCount++;if(deckNotice&&readCount%20===0){deckNotice.textContent='バックアップを復元しています… '+added+'個の一瞬を準備';deckNotice.className='note deckNotice';}
    });
    const acceptedSourceIds=new Set();
    for(const [sourceId,src] of acceptedSources){
      const st=sourceStats.get(sourceId);if(!st?.count)continue;
      const sourceIncarnation=prefix.slice(RESTORE_STAGE_PREFIX.length,-1);
      await stage(SOURCE_STORE,{...src,sourceIncarnation,candidateCount:st.count,storageBytes:st.bytes,opfsName:null,opfsReady:false,opfsWriting:false,resumeNeedsFile:st.hasPending});
      acceptedSourceIds.add(sourceId);
    }
    const afterIds=new Set([...existingFrameIds,...[...acceptedFrameIds].map(String)]);
    const drawState=cur.count===0&&header.drawState?{
      universeIds:(header.drawState.universeIds||[]).filter(id=>afterIds.has(String(id))),
      remainingIds:(header.drawState.remainingIds||[]).filter(id=>afterIds.has(String(id))),cycle:Number(header.drawState.cycle)||1
    }:{universeIds:[],remainingIds:[],cycle:1};
    const selection=cur.count===0&&Array.isArray(header.selectedSourceIds)
      ?header.selectedSourceIds.filter(id=>existingSourceIds.has(String(id))||acceptedSourceIds.has(id)):null;
    // The staged records and all destination stores participate in one IDB
    // transaction. Abort on a concurrent ID collision rather than overwrite.
    const db=await openDB();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction([SOURCE_STORE,FRAME_STORE,REPLAY_STORE,META_STORE],'readwrite',{durability:'strict'});
      const meta=tx.objectStore(META_STORE);
      const snapshots=[tx.objectStore(SOURCE_STORE).getAll(),tx.objectStore(FRAME_STORE).getAllKeys(),
        tx.objectStore(REPLAY_STORE).getAllKeys(),meta.get('drawState'),meta.get('selectedSourceIds')];
      let pending=snapshots.length,reason=null;
      const keys=x=>x.map(String).sort().join('\u0000');
      const sources=x=>x.map(v=>[String(v.id),String(v.fingerprint),Number(v.candidateCount)||0,Number(v.storageBytes)||0]).sort((a,b)=>a[0].localeCompare(b[0]));
      const check=()=>{
        if(--pending)return;
        const changed=JSON.stringify(sources(snapshots[0].result))!==JSON.stringify(sources(cur.sources))||
          keys(snapshots[1].result)!==keys([...existingFrameIds])||keys(snapshots[2].result)!==keys([...existingReplayIds])||
          JSON.stringify(snapshots[3].result||null)!==JSON.stringify(previousDrawState)||
          JSON.stringify(snapshots[4].result||null)!==JSON.stringify(previousSelectedState);
        if(changed){reason=new Error('復元中にデータが変更されました。もう一度お試しください');tx.abort();return;}
        const req=meta.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));
        req.onsuccess=()=>{const c=req.result;if(!c){
          if(added&&cur.count===0)meta.put({key:'drawState',value:drawState,updatedAt:Date.now()});
          if(added&&selection)meta.put({key:'selectedSourceIds',value:selection,updatedAt:Date.now()});
          return;
        }
          const entry=c.value;tx.objectStore(entry.store).add(entry.value);c.delete();c.continue();
        };
      };
      snapshots.forEach(req=>{req.onsuccess=check;});
      tx.oncomplete=resolve;tx.onerror=()=>reject(reason||tx.error);tx.onabort=()=>reject(reason||tx.error||new Error('バックアップの確定に失敗しました'));
    });
    committed=true;
    if(added&&selection){selectedSourceIds.clear();selection.forEach(id=>selectedSourceIds.add(id));selectionLoaded=true;}
    await requestPersistence().catch(err=>console.warn('persistence request failed',err));
    await renderDeck().catch(err=>console.warn('restore render failed',err));
    if(deckNotice){deckNotice.textContent=added+'個の一瞬をバックアップから復元しました。';deckNotice.className='note deckNotice ok';}
  }catch(err){
    if(!committed)try{await cleanRestoreStages(prefix);}catch(cleanupError){console.warn('restore staging cleanup failed',cleanupError);}
    throw err;
  }
}
async function restoreDeck(file){
  return withDeckTransfer(async cleanupPrior=>{
    const readRecords=onRecord=>readNdjson(file,onRecord);
    const streamFormat=/"format"\s*:\s*"memory-moments-roulette-deck-stream"/;
    const legacyFormat=/"format"\s*:\s*"memory-moments-roulette-deck"/;
    const prefix=await file.slice(0,8192).text();
    const firstLine=(prefix.split(/\r?\n/,1)[0]||'').trim();
    if(streamFormat.test(firstLine))return restoreDeckStreamLocked(readRecords,cleanupPrior);
    if(legacyFormat.test(firstLine))return restoreDeckLegacy(file,cleanupPrior);
    // Bound header probing. Legacy is commonly a single huge JSON line; never
    // read/parse that entire line just to identify the format.
    if(!prefix.includes('\n')&&file.size>8192){
      const extended=await file.slice(0,Math.min(file.size,1024*1024)).text();
      const line=extended.split(/\r?\n/,1)[0]||'';
      if(streamFormat.test(line))return restoreDeckStreamLocked(readRecords,cleanupPrior);
    }
    return restoreDeckLegacy(file,cleanupPrior);
  });
}
async function clearDeck(){
  if(deckClearInProgress)return;
  if(deckTransferBusy){alert('バックアップまたは復元が実行中です');return;}
  if(!confirm('思い出おみくじデッキをすべて削除しますか？ お気に入りや保存済みルーレット履歴は削除しません。'))return;
  deckClearInProgress=true;
  if(deckClearBtn)deckClearBtn.disabled=true;
  cancelAnalysisRetry();
  deckJobEpoch++;
  const pendingJobs=[...queuedSourceJobs.values(),...opfsWriteJobs.values()];
  for(const id of new Set([...pendingJobs.map(job=>job.sourceId),...analysisResumeSourceIds,...liveReplaySourceFiles.keys(),...thumbnailJobs.keys()]))invalidateSourceJobs(id);
  liveReplaySourceFiles.clear();
  try{
    const sources=await withDeckMutation(async()=>{
      const db=await openDB();
      return new Promise((res,rej)=>{
        const tx=db.transaction([SOURCE_STORE,FRAME_STORE,META_STORE,REPLAY_STORE],'readwrite',{durability:'strict'});
        const ss=tx.objectStore(SOURCE_STORE),records=ss.getAll();
        records.onsuccess=()=>{records.result.forEach(source=>invalidateSourceJobs(source.id));ss.clear();
          tx.objectStore(FRAME_STORE).clear();tx.objectStore(REPLAY_STORE).clear();
          tx.objectStore(META_STORE).delete('drawState');tx.objectStore(META_STORE).delete('selectedSourceIds');};
        tx.oncomplete=()=>res(records.result);tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||new Error('IndexedDB transaction aborted'));
      });
    });
    selectedSourceIds.clear();selectionLoaded=true;
    // Do not hold the deck lock while waiting for an ongoing OPFS copy.
    await clearOpfsSourceFiles(sources);
    deckNotice.textContent='思い出デッキを削除しました。';
    deckNotice.className='note deckNotice';
    await renderDeck();
  }catch(err){alert('思い出デッキを削除できませんでした: '+(err?.message||err));}
  finally{deckClearInProgress=false;if(deckClearBtn)deckClearBtn.disabled=false;}
}
deckClearBtn?.addEventListener('click',clearDeck);
deckBackupBtn?.addEventListener('click',backupDeck);
deckRestoreBtn?.addEventListener('click',()=>deckRestoreInput?.click());
deckRestoreInput?.addEventListener('change',async()=>{
  const f=deckRestoreInput.files?.[0];
  if(!f)return;
  try{await restoreDeck(f);}catch(e){alert('復元できませんでした: '+(e?.message||e));}
  deckRestoreInput.value='';
});
deckSearch?.addEventListener('input',()=>renderSourceLibraries());
deckSearch?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();renderSourceLibraries();}});
deckSort?.addEventListener('change',()=>renderSourceLibraries());
deckSelectAllBtn?.addEventListener('click',async()=>{
  const visible=filteredSortedSources(lastDeckSources);
  if(!visible.length)return;
  visible.forEach(s=>selectedSourceIds.add(s.id));
  await saveSelectedSources();
  updateSelectionStatus(lastDeckSources);
  renderSourceLibraries();
});
deckClearSelectionBtn?.addEventListener('click',async()=>{
  selectedSourceIds.clear();
  await saveSelectedSources();
  updateSelectionStatus(lastDeckSources);
  renderSourceLibraries();
});
document.addEventListener('visibilitychange',()=>{
  if(processing&&document.hidden){
    deckNotice.textContent='シーン分析中です。OSに停止されない限り処理を続け、停止された場合も完了済みデータは残ります。';
    deckNotice.className='note deckNotice';
  }
  if(!document.hidden){
    resumeInterruptedAnalyses().catch(err=>console.warn('analysis resume failed',err));
    resumePendingBackgroundWork().catch(err=>console.warn('background resume failed',err));
  }
});
window.addEventListener('pageshow',()=>{
  resumeInterruptedAnalyses().catch(err=>console.warn('analysis resume failed',err));
  resumePendingBackgroundWork().catch(err=>console.warn('background resume failed',err));
});
requestPersistence().catch(()=>{});
// GIF list includes current saved deck videos and older standalone roulette records.
// Earlier versions stored frames only in the 'creations' table, not 'deckSources'.
let gifLegacyRefs=new Map();
function gifCatalogDate(date){
  return {
    dateMs:date.getTime(),
    monthKey:date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0'),
    monthLabel:date.getFullYear()+'年'+(date.getMonth()+1)+'月',
    dateLabel:(date.getMonth()+1)+'/'+date.getDate()+' '+date.toLocaleTimeString(window.MemoryI18n?.language||'ja-JP',{hour:'2-digit',minute:'2-digit'})
  };
}
function oldGifGroupKey(creation,index){
  if(!creation.deckMode)return 'single';
  const sourceId=creation.deckSourceIds?.[index]||creation.deckSourceNames?.[index];
  return sourceId?'source:'+String(sourceId):null;
}
window.__memoryGifListSources=async()=>{
  const [saved,creations]=await Promise.all([
    stats(),
    typeof dbAll==='function'?dbAll():Promise.resolve([])
  ]);
  window.__memoryGifUnavailableShortHistoryCount=0;
  const entries=saved.sources.filter(src=>Number(src.candidateCount)>0).map(src=>({
    id:String(src.id),label:sourceDisplayName(src),searchText:sourceSearchText(src),
    count:Number(src.candidateCount)||0,
    thumbnail:src.thumbnailData||'',origin:'deck',
    ...gifCatalogDate(sourceMomentDate(src))
  }));
  const savedIds=new Set(saved.sources.map(x=>String(x.id)));
  const seenOldSources=new Set();
  const refs=new Map();
  let shortHistoryCount=0;
  for(const creation of creations){
    if(!Array.isArray(creation?.frames)||!creation.frames.length)continue;
    const groups=new Map();
    creation.frames.forEach((img,index)=>{
      if(typeof img!=='string'||!img.startsWith('data:image/'))return;
      const key=oldGifGroupKey(creation,index);
      if(!key)return;
      const sourceId=creation.deckSourceIds?.[index];
      if(creation.deckMode&&sourceId&&savedIds.has(String(sourceId)))return;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push({image:img,time:Number(creation.times?.[index]),index});
    });
    for(const [key,frames] of groups){
      if(frames.length<2){shortHistoryCount++;continue;}
      const historicalId=creation.deckMode?key:'creation:'+String(creation.id);
      if(creation.deckMode&&seenOldSources.has(historicalId))continue;
      seenOldSources.add(historicalId);
      const id='legacy-gif:'+String(creation.id)+':'+key;
      refs.set(id,{creationId:creation.id,groupKey:key});
      const first=frames[Math.floor((frames.length-1)/2)].image;
      const dt=gifCatalogDate(sourceMomentDate({lastModified:creation.createdAt,addedAt:creation.updatedAt}));
      const label=creation.deckMode
        ? String(creation.deckSourceNames?.[frames[0].index]||creation.title||dt.dateLabel)
        : String(creation.title||dt.dateLabel);
      entries.push({id,label,count:frames.length,thumbnail:first,origin:'legacy',...dt});
    }
  }
  gifLegacyRefs=refs;
  window.__memoryGifUnavailableShortHistoryCount=shortHistoryCount;
  return entries.sort((a,b)=>b.dateMs-a.dateMs);
};
window.__memoryGifLoadSource=async sourceId=>{
  const ref=gifLegacyRefs.get(sourceId);
  if(ref){
    const creation=await dbGet(ref.creationId);
    const frames=[];
    (creation?.frames||[]).forEach((img,index)=>{
      if(typeof img!=='string'||!img.startsWith('data:image/'))return;
      if(oldGifGroupKey(creation,index)!==ref.groupKey)return;
      const time=Number(creation?.times?.[index]);
      frames.push({image:img,time:Number.isFinite(time)?time:index,index});
    });
    return frames.sort((a,b)=>a.time-b.time||a.index-b.index);
  }
  const frames=await framesForSource(sourceId);
  return frames.filter(fr=>typeof fr.imageData==='string'&&fr.imageData.startsWith('data:image/'))
    .sort((a,b)=>(Number(a.timestamp)||0)-(Number(b.timestamp)||0)||String(a.id).localeCompare(String(b.id)))
    .map((fr,index)=>({image:fr.imageData,time:Number.isFinite(Number(fr.timestamp))?Number(fr.timestamp):index,index}));
};
window.__memoryDeckRender=()=>renderDeck();
window.__memoryDeckStartSelection=async()=>{
  libraryManageMode=false;
  deckCard.classList.remove('manage-mode');
  if(deckLibraryManageBtn)deckLibraryManageBtn.textContent='動画を管理';
  if(deckLibraryManageNote)deckLibraryManageNote.textContent='タップして今回使う動画を選びます。';
  selectedSourceIds.clear();
  selectionLoaded=true;
  await saveSelectedSources();
  renderSourceLibraries();
  updateSelectionStatus(lastDeckSources);
};
if(navigator.locks?.request)navigator.locks.request(RESTORE_LOCK,{ifAvailable:true},async lock=>{
  if(!lock)return;
  try{await cleanRestoreStages();}finally{await cleanupStaleBackupExports();}
}).catch(err=>console.warn('restore staging recovery failed',err));
else cleanupStaleBackupExports().catch(err=>console.warn('backup export recovery failed',err));
renderDeck().catch(err=>{console.error(err);deckStatus.textContent='デッキ情報を読み込めませんでした。';});
resumeInterruptedAnalyses().catch(err=>console.warn('analysis resume failed',err));
resumePendingBackgroundWork().catch(err=>console.warn('background resume failed',err));
})();
