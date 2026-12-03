const FORTUNE_ICONS={"大大吉":"🎊","大吉":"🌟","中吉":"✨","小吉":"🍀","吉":"🎈","末吉":"🌸","凶":"☁️","大凶":"⚡","特大吉":"🎊"};
const FORTUNE_COLORS={"大大吉":"#9f003f","大吉":"#b40000","中吉":"#b85d00","小吉":"#28752c","吉":"#754600","末吉":"#8b5f00","凶":"#56616c","大凶":"#4b2b7f","特大吉":"#9a5b00"};
const FORTUNE_MESSAGES={"大大吉":"特別な運勢。思いがけない一瞬との出会いまで、今日のおみくじの結果です。","大吉":"今日は特別ないい日。笑顔で過ごすとさらに運気アップ！","中吉":"いい流れの日。落ち着いて進めばいいことがありそう。","小吉":"小さな幸せを見つけられる日。やさしい気持ちで。","吉":"安定したいい日。いつも通りがいちばんの近道です。","末吉":"これからじわっと上向き。あせらずゆっくりいこう。","凶":"今日は慎重めで。無理せず、のんびりが吉です。","大凶":"ひと休みの日。深呼吸して、気楽にいきましょう。","特大吉":"特別な運勢。思いがけない一瞬との出会いまで、今日のおみくじの結果です。"};
const resultTextSources=new WeakMap();
function setLocalizedResultText(element,source){
  if(!element)return;
  resultTextSources.set(element,String(source??''));
  if(window.MemoryI18n?.setText)window.MemoryI18n.setText(element,source);
  else element.textContent=String(source??'');
}
const FORTUNE_WEIGHTS=[["大吉",10],["吉",20],["中吉",20],["小吉",20],["末吉",15],["凶",10],["大凶",5]];
function drawFortune(){
  const total=FORTUNE_WEIGHTS.reduce((s,x)=>s+x[1],0);
  let r=Math.random()*total;
  for(const [name,w] of FORTUNE_WEIGHTS){r-=w;if(r<0)return name;}
  return "吉";
}
const $=id=>document.getElementById(id);
const fileInput=$("fileInput"), frameCountEl=$("frameCount"), plainModeEl=$("plainMode"), showFortunesEl=$("showFortunes"), previewSection=$("previewSection"), progressWrap=$("progressWrap"), progressBar=$("progressBar"), progressText=$("progressText"), grid=$("grid"), previewTitle=$("previewTitle"), previewNote=$("previewNote"), analysisStatus=$("analysisStatus"), playBtn=$("playBtn"), reextractBtn=$("reextractBtn"), library=$("library");
const video=$("video"), captureCanvas=$("captureCanvas"), smallCanvas=$("smallCanvas"), ctx=captureCanvas.getContext("2d",{willReadFrequently:true}), sctx=smallCanvas.getContext("2d",{willReadFrequently:true});
const playSection=$("playSection"), stage=$("stage"), playImage=$("playImage"), fortuneBadge=$("fortuneBadge"), resultCard=$("resultCard"), resultText=$("resultText"), message=$("message"), rouletteBadge=$("rouletteBadge"), tapHint=$("tapHint");
const bigOverlay=$("bigOverlay");
const classicRouletteAction=$('classicRouletteAction');
let objectUrl=null, lastFile=null, currentSourceKey=null, selectedFrames=[], selectedFortunes=[], selectedAppealDetails=[], currentCreation=null, activeCreation=null, running=false, timer=null, currentIndex=0, primed=false;
const rouletteDisplayEl=$('rouletteDisplay');
const PUBLIC_SETTINGS_KEY=appStorageName('memory-roulette-settings-v1');
let publicSettingsChanged=false;
let restoringPublicSettings=false;
let publicSettingsWrites=Promise.resolve();
function applyPublicSettings(data){
  const frame=String(data.frameCount||'auto');
  if([...frameCountEl.options].some(x=>x.value===frame))frameCountEl.value=frame;
  plainModeEl.checked=!!data.plainMode;
  rouletteDisplayEl.value=data.rouletteDisplay==='random'?'random':'reel';
  if(showFortunesEl)showFortunesEl.checked=!!data.showFortunes;
}
function loadPublicSettings(){
  let data={};
  try{data=JSON.parse(localStorage.getItem(PUBLIC_SETTINGS_KEY)||'{}')||{};}catch(e){}
  applyPublicSettings(data);
}
function cachePublicSettings(data){
  try{
    const encoded=JSON.stringify(data);
    if(localStorage.getItem(PUBLIC_SETTINGS_KEY)!==encoded)localStorage.setItem(PUBLIC_SETTINGS_KEY,encoded);
  }catch(e){}
}
function savePublicSettings(){
  if(restoringPublicSettings)return;
  publicSettingsChanged=true;
  const data={
    frameCount:frameCountEl.value||'auto',
    plainMode:!!plainModeEl.checked,
    rouletteDisplay:rouletteDisplayEl.value,
    showFortunes:!!showFortunesEl?.checked
  };
  cachePublicSettings(data);
  // Android Chrome may lose recent localStorage writes when force-stopped.
  // Keep a transaction-backed copy with the deck metadata as well.
  publicSettingsWrites=publicSettingsWrites.then(async()=>{
    const db=await openDB();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('deckMeta','readwrite',{durability:'strict'});
      const store=tx.objectStore('deckMeta');
      const request=store.get('publicSettings');
      request.onsuccess=()=>{
        const old=request.result?.value;
        if(!old||Object.keys(data).some(key=>old[key]!==data[key])){
          store.put({key:'publicSettings',value:data,updatedAt:Date.now()});
        }
      };
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
    });
  }).catch(err=>console.warn('settings persistence failed',err));
  window.__memorySettingsSavePromise=publicSettingsWrites;
}
async function restoreDurablePublicSettings(){
  try{
    const db=await openDB();
    const saved=await new Promise((resolve,reject)=>{
      const r=db.transaction('deckMeta').objectStore('deckMeta').get('publicSettings');
      r.onsuccess=()=>resolve(r.result?.value);r.onerror=()=>reject(r.error);
    });
    if(saved&&!publicSettingsChanged){
      applyPublicSettings(saved);
      cachePublicSettings(saved);
      restoringPublicSettings=true;
      try{
        plainModeEl.dispatchEvent(new Event('change',{bubbles:true}));
        showFortunesEl?.dispatchEvent(new Event('change',{bubbles:true}));
      }finally{restoringPublicSettings=false;}
    }else if(!saved&&!publicSettingsChanged&&localStorage.getItem(PUBLIC_SETTINGS_KEY)){
      savePublicSettings();
    }
  }catch(err){console.warn('settings restore failed',err);}
}
loadPublicSettings();
if(showFortunesEl)showFortunesEl.dispatchEvent(new Event('change',{bubbles:true}));
function sourceKeyFor(file){return file?`${file.name}|${file.size}|${file.lastModified}`:null;}
function modeName(){return plainModeEl.checked?"roulette":"omikuji";}
function autoTitle(mode){const d=new Date(); const pad=n=>String(n).padStart(2,'0'); return mode==='omikuji' ? `思い出おみくじ ${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}` : `思い出ルーレット ${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;}
function shuffle(arr){const a=arr.slice(); for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]];} return a;}
function manualTargetCount(){const v=frameCountEl.value; return v==='auto'?null:Number(v);}
function autoTargetCount(duration,distinctCount,totalCount){ const choices=[12,14,16,18,20,24,28]; let desired=18; if(duration<4) desired=12; else if(duration<7) desired=14; else if(duration<12) desired=16; else if(duration<20) desired=18; else if(duration<35) desired=20; else if(duration<60) desired=24; else desired=28; const diversity=totalCount>0?distinctCount/totalCount:0.5; if(diversity<0.22) desired-=4; else if(diversity<0.35) desired-=2; else if(diversity>0.68) desired+=2; desired=Math.max(12,Math.min(28,desired)); return choices.reduce((best,x)=>Math.abs(x-desired)<Math.abs(best-desired)?x:best,choices[0]); }
function updatePreviewMeta(){ const mode=modeName(); previewTitle.textContent=mode==='omikuji' ? '自動で作成したおみくじ' : '自動で作成した思い出ルーレット'; previewNote.textContent=mode==='omikuji' ? '保存名は自動で付けます。必要なら保存後に変更できます。特徴度は写真の良し悪しを決める点数ではなく、候補どうしの違いを見るための補助値です。' : '保存名は自動で付けます。必要なら保存後に変更できます。'; }
plainModeEl.addEventListener('change',async()=>{ savePublicSettings(); if(selectedFrames.length){ if(modeName()==='omikuji'){ selectedFortunes=await assignFortunes(selectedFrames); } renderGrid(); } updatePreviewMeta(); });
frameCountEl.addEventListener('change',savePublicSettings);
rouletteDisplayEl.addEventListener('change',savePublicSettings);
showFortunesEl?.addEventListener('change',savePublicSettings);
function once(target,event,timeout=6000){return new Promise((resolve,reject)=>{let done=false; const fn=()=>{if(done)return; done=true; clearTimeout(to); target.removeEventListener(event,fn); resolve();}; const to=setTimeout(()=>{if(done)return; done=true; target.removeEventListener(event,fn); reject(new Error(event+' timeout'));},timeout); target.addEventListener(event,fn,{once:true});})}
async function loadVideo(file){ if(objectUrl) URL.revokeObjectURL(objectUrl); currentSourceKey=sourceKeyFor(file); objectUrl=URL.createObjectURL(file); video.src=objectUrl; video.load(); if(video.readyState<1) await once(video,'loadedmetadata',10000); if(!isFinite(video.duration)||video.duration<=0) throw new Error('動画の長さを取得できません'); }
async function seekTo(t){ const safe=Math.max(0,Math.min(video.duration-.04,t)); if(Math.abs(video.currentTime-safe)>.02){ video.currentTime=safe; try{await once(video,'seeked',6000)}catch(e){} } await new Promise(r=>setTimeout(r,35)); }
function setupCanvas(){ const maxW=420, scale=Math.min(1,maxW/video.videoWidth); captureCanvas.width=Math.max(2,Math.round(video.videoWidth*scale)); captureCanvas.height=Math.max(2,Math.round(video.videoHeight*scale)); }
function descriptorAndQuality(sourceCanvas=captureCanvas,smallContext=sctx){ const w=sourceCanvas.width,h=sourceCanvas.height,cw=Math.round(w*.68),ch=Math.round(h*.68); const sx=Math.round((w-cw)/2),sy=Math.round((h-ch)/2); smallContext.drawImage(sourceCanvas,sx,sy,cw,ch,0,0,28,28); const d=smallContext.getImageData(0,0,28,28).data, gray=new Float32Array(784); let mean=0,sharp=0; for(let i=0,p=0;i<d.length;i+=4,p++){const g=d[i]*.299+d[i+1]*.587+d[i+2]*.114; gray[p]=g; mean+=g;} mean/=gray.length; for(let y=1;y<27;y++)for(let x=1;x<27;x++){const p=y*28+x,g=gray[p]; sharp+=Math.abs(g-gray[p-1])+Math.abs(g-gray[p-28]);} sharp/=(26*26*2); const exposure=1-Math.min(1,Math.abs(mean-128)/128); return {desc:Array.from(gray),sharp,quality:sharp*.8+exposure*18}; }
function dist(a,b){ let s=0; for(let i=0;i<a.length;i++){const d=a[i]-b[i]; s+=d*d;} return Math.sqrt(s/a.length); }
async function captureCandidate(time){ await seekTo(time); ctx.drawImage(video,0,0,captureCanvas.width,captureCanvas.height); const q=descriptorAndQuality(); return {time,dataUrl:captureCanvas.toDataURL('image/jpeg',.84),...q}; }
function chooseDiverse(list,n){ if(list.length<=n) return list.slice().sort((a,b)=>a.time-b.time); const ranked=[...list].sort((a,b)=>b.quality-a.quality), chosen=[ranked[0]], rem=list.filter(x=>x!==ranked[0]); while(chosen.length<n&&rem.length){ let bi=0,bs=-1e9; for(let i=0;i<rem.length;i++){ let md=1e9; for(const s of chosen) md=Math.min(md,dist(rem[i].desc,s.desc)); const score=md*1.7+rem[i].quality*.28; if(score>bs){bs=score;bi=i;} } chosen.push(rem.splice(bi,1)[0]); } return chosen.sort((a,b)=>a.time-b.time); }
function normalizeScores(arr){
const vals=arr.slice();
const finite=vals.filter(Number.isFinite);
if(!finite.length) return vals.map(_=>0.5);
const min=Math.min(...finite), max=Math.max(...finite);
if(Math.abs(max-min)<1e-9) return vals.map(_=>0.5);
return vals.map(v=>Number.isFinite(v)?(v-min)/(max-min):0.5);
}
function visualRarity(frames){
if(frames.length<2) return frames.map(_=>0.5);
const raw=frames.map((f,i)=>{
const ds=[];
for(let j=0;j<frames.length;j++) if(i!==j && f.desc && frames[j].desc) ds.push(dist(f.desc,frames[j].desc));
if(!ds.length) return 0;
ds.sort((a,b)=>a-b);
const k=Math.min(3,ds.length);
const nearest=ds.slice(0,k).reduce((a,b)=>a+b,0)/k;
const median=ds[Math.floor(ds.length/2)];
return nearest*0.7+median*0.3;
});
return normalizeScores(raw);
}
function temporalChange(frames){
if(frames.length<2) return frames.map(_=>0.5);
const raw=frames.map((f,i)=>{
const ds=[];
if(i>0 && f.desc && frames[i-1].desc) ds.push(dist(f.desc,frames[i-1].desc));
if(i<frames.length-1 && f.desc && frames[i+1].desc) ds.push(dist(f.desc,frames[i+1].desc));
return ds.length?ds.reduce((a,b)=>a+b,0)/ds.length:0;
});
return normalizeScores(raw);
}
function computeAppealDetails(frames){
const clarity=normalizeScores(frames.map(f=>f.quality||0));
const rarity=visualRarity(frames);
const change=temporalChange(frames);
const details=frames.map((f,i)=>({
clarity:clarity[i],rarity:rarity[i],change:change[i],
raw:clarity[i]*0.45+rarity[i]*0.35+change[i]*0.20
}));
const overall=normalizeScores(details.map(x=>x.raw));
details.forEach((x,i)=>{
x.score=Math.round(overall[i]*100);
x.clarityScore=Math.round(x.clarity*100);
x.rarityScore=Math.round(x.rarity*100);
x.changeScore=Math.round(x.change*100);
});
if(analysisStatus){
analysisStatus.style.display='block';
analysisStatus.className='note analysisStatus ok';
analysisStatus.textContent='特徴度はAIを使わず、動画内の相対差から算出しています。くっきり45%・珍しさ35%・前後からの変化20%。写真の良し悪しを採点する値ではありません。';
}
return details;
}
async function assignFortunes(frames){
selectedAppealDetails=computeAppealDetails(frames);
return frames.map(()=>drawFortune());
}
let legacyExtractionActive=false;
async function extractFromCurrentFile(){
if(legacyExtractionActive)return;
const file=fileInput.files?.[0] || lastFile; if(!file) return; lastFile=file;
legacyExtractionActive=true;
progressWrap.style.display='block'; previewSection.classList.remove('has-content'); previewSection.style.display='none'; progressBar.style.width='2%'; progressText.textContent='動画を読み込んでいます...';
try{
await loadVideo(file);
if(!(video.videoWidth>0&&video.videoHeight>0))throw new Error('動画のサイズを取得できません');
setupCanvas();
const manualTarget=manualTargetCount();
const sampleHint=manualTarget||28;
const sampleCount=Math.min(90, Math.max(sampleHint*4, Math.ceil(video.duration*3)));
const start=Math.min(.15,video.duration*.02), end=Math.max(start,video.duration-.08), times=[];
for(let i=0;i<sampleCount;i++) times.push(start+(end-start)*(sampleCount===1?0:i/(sampleCount-1)));
const candidates=[];
for(let i=0;i<times.length;i++){ progressText.textContent=`候補を確認中... ${i+1}/${times.length}`; progressBar.style.width=(5+60*i/times.length)+'%'; candidates.push(await captureCandidate(times[i])); }
const sorted=[...candidates].sort((a,b)=>a.time-b.time), filtered=[];
for(const c of sorted){ if(c.sharp<4) continue; const prev=filtered[filtered.length-1]; if(prev && dist(c.desc,prev.desc)<4.2){ if(c.quality>prev.quality) filtered[filtered.length-1]=c; } else filtered.push(c); }
const target=manualTarget||autoTargetCount(video.duration,filtered.length,sorted.length);
selectedFrames=chooseDiverse(filtered.length>=target?filtered:sorted,target);
if(modeName()==='omikuji'){ progressText.textContent='候補の特徴を整理し、運勢サンプルを準備しています...'; progressBar.style.width='78%'; selectedFortunes=await assignFortunes(selectedFrames); } else { selectedFortunes=[]; selectedAppealDetails=[]; }
progressBar.style.width='100%'; progressText.textContent=`${manualTarget?'':'おまかせで'}${selectedFrames.length}枚を選びました`;
renderGrid(); updatePreviewMeta(); previewSection.style.display='none';
if(selectedFrames.length){
  // Legacy extraction path must behave like the deck path: go straight to play.
  currentCreation=makeCreation();
  persistCreation(currentCreation).catch(e=>console.error('roulette history save failed',e));
  preparePlay(currentCreation);
}
}catch(e){ console.error(e); progressText.textContent='動画を処理できませんでした'; alert('動画を処理できませんでした: '+e.message); }
finally{legacyExtractionActive=false;}
}
function renderGrid(){
grid.innerHTML='';
const showFortune=modeName()==='omikuji';
selectedFrames.forEach((f,i)=>{
const d=document.createElement('div');d.className='thumbWrap';
const fortune=selectedFortunes[i],a=selectedAppealDetails[i];
d.innerHTML=`<div class="thumb"><img src="${f.dataUrl}">${showFortune&&a?`<span class="scoreChip">特徴度 ${a.score}</span>`:''}<div class="thumbInfo"><span>${i+1} / ${f.time.toFixed(1)}s</span>${showFortune?`<span class="fchip">${FORTUNE_ICONS[fortune]||'🎴'} ${fortune}</span>`:''}</div></div>${showFortune&&a?`<div class="scoreDetails">くっきり ${a.clarityScore} ・ 珍しさ ${a.rarityScore} ・ 変化 ${a.changeScore}</div>`:''}`;
grid.appendChild(d);
});
}
function makeCreation(){ const mode=modeName(); const id=currentCreation?.id || ('r'+Date.now()+Math.random().toString(36).slice(2,8)); return { id, title: currentCreation?.title || autoTitle(mode), createdAt: currentCreation?.createdAt || Date.now(), updatedAt: Date.now(), sourceKey: currentSourceKey, mode, frames: selectedFrames.map(f=>f.dataUrl), fortunes: mode==='omikuji' ? selectedFortunes.slice() : [], times: selectedFrames.map(f=>f.time), appeal: mode==='omikuji' ? selectedAppealDetails.map(x=>({score:x.score,clarityScore:x.clarityScore,rarityScore:x.rarityScore,changeScore:x.changeScore})) : [] }; }
const DBNAME=appStorageName('babyExpressionRouletteDB'), STORE='creations';
const LAST_ROULETTE_KEY=appStorageName('memory-moments-last-roulette-v1');
function isRouletteExperiment(){
  return typeof document!=='undefined'&&document.body?.hasAttribute('data-roulette-experiment');
}
function appStorageName(name){return isRouletteExperiment()?name+'-experiment':name;}
const receivedDrawStates=new WeakMap();
const receivedDrawKey=id=>'receivedDrawState:'+id;
// Reuse one connection (including an in-flight open) per database/version.
const managedDatabases=new Map();
function openManagedDatabase(name,version,upgrade,onInvalidate){
  const key=name+':'+version;
  const existing=managedDatabases.get(key);
  if(existing){
    if(!existing.db)return existing.promise;
    try{
      // Safari can silently invalidate a cached connection while suspended.
      // A readonly transaction probes the connection without changing data.
      existing.db.transaction(existing.db.objectStoreNames[0],'readonly');
      return existing.promise;
    }catch(error){
      if(error?.name!=='InvalidStateError')return Promise.reject(error);
      managedDatabases.delete(key);
      existing.db.close();
      onInvalidate?.();
    }
  }
  const entry={};
  managedDatabases.set(key,entry);
  const forget=()=>{if(managedDatabases.get(key)===entry)managedDatabases.delete(key);};
  entry.promise=new Promise((resolve,reject)=>{
    let request,abandoned=false;
    const fail=error=>{abandoned=true;forget();reject(error);};
    try{request=indexedDB.open(name,version);}
    catch(error){fail(error);return;}
    request.onblocked=()=>fail(new Error('別のタブでデータベースが使用中です。閉じて再試行してください。'));
    request.onerror=()=>fail(request.error||new Error('IndexedDB open failed'));
    request.onupgradeneeded=()=>{
      // A previously rejected blocked request may be resumed by the browser.
      if(abandoned){request.transaction.abort();return;}
      upgrade(request.result);
    };
    request.onsuccess=()=>{
      const db=request.result;
      if(abandoned){db.close();return;}
      const invalidate=()=>{forget();onInvalidate?.();};
      db.onversionchange=()=>{db.close();invalidate();};
      db.onclose=invalidate;
      entry.db=db;
      resolve(db);
    };
  });
  return entry.promise;
}
function openFavoriteDB(){
  return openManagedDatabase(appStorageName('babyExpressionRouletteLabDB'),1,db=>{
    if(!db.objectStoreNames.contains('dailyPhotos'))db.createObjectStore('dailyPhotos',{keyPath:'id'});
  },()=>window.__memoryInvalidateFavoriteBytes?.());
}
function openDB(){return openManagedDatabase(DBNAME,3,db=>{
  if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'id'});
  if(!db.objectStoreNames.contains('deckSources')){
    const s=db.createObjectStore('deckSources',{keyPath:'id'});
    s.createIndex('fingerprint','fingerprint',{unique:false});
  }
  if(!db.objectStoreNames.contains('deckFrames')){
    const s=db.createObjectStore('deckFrames',{keyPath:'id'});
    s.createIndex('sourceVideoId','sourceVideoId',{unique:false});
  }
  if(!db.objectStoreNames.contains('deckMeta'))db.createObjectStore('deckMeta',{keyPath:'key'});
  if(!db.objectStoreNames.contains('deckReplays'))db.createObjectStore('deckReplays',{keyPath:'id'});
})}
async function rawDbPut(x,preserveHistory=false){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite');
    const store=tx.objectStore(STORE);
    if(preserveHistory){
      const request=store.get(x.id);
      request.onsuccess=()=>{
        const saved=request.result;
        store.put(saved?{...x,drawHistory:saved.drawHistory}:x);
      };
    }else store.put(x);
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
  });
}
function serializeCreationForStorage(x){
  if(!x||x.storageFormat!=='deck-ref-v1'||!Array.isArray(x.deckCandidateIds)||!x.deckCandidateIds.length)return x;
  const y={...x,frameCount:Number(x.frameCount)||x.frames?.length||x.deckCandidateIds.length};
  delete y.frames;
  return y;
}
async function getDeckFrameRecords(ids){
  const list=Array.isArray(ids)?ids.filter(Boolean):[];
  if(!list.length)return [];
  const db=await openDB();
  return new Promise((res,rej)=>{
    const tx=db.transaction('deckFrames','readonly');
    const store=tx.objectStore('deckFrames');
    const out=new Array(list.length);
    let left=list.length,failed=false;
    list.forEach((id,i)=>{
      const r=store.get(id);
      r.onsuccess=()=>{out[i]=r.result||null;if(--left===0&&!failed)res(out);};
      r.onerror=()=>{if(failed)return;failed=true;rej(r.error);};
    });
  });
}
async function hydrateCreation(x){
  if(!x)return null;
  if(Array.isArray(x.frames)&&x.frames.length)return x;
  if(x.storageFormat!=='deck-ref-v1'||!Array.isArray(x.deckCandidateIds)||!x.deckCandidateIds.length)return x;
  const records=await getDeckFrameRecords(x.deckCandidateIds);
  if(records.some(fr=>!fr?.imageData))return {...x,frames:[],missingDeckFrames:true};
  return {...x,frames:records.map(fr=>fr.imageData),frameCount:records.length};
}
async function dbPut(x){return rawDbPut(serializeCreationForStorage(x),true)}
async function dbGetRaw(id){if(!id)return null;const db=await openDB();return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).get(id);r.onsuccess=()=>res(r.result||null);r.onerror=()=>rej(r.error)})}
async function dbGet(id){return hydrateCreation(await dbGetRaw(id))}
// Received roulette IDs are content-addressed: re-opening the same photos
// never overwrites previously saved spin results. Never trust a claimed ID
// supplied by a standalone HTML file.
async function saveReceivedCreation(c){
 if(!c?.shareImported||!Array.isArray(c.frames)||c.frames.length<2||c.frames.length>120)throw new Error('受信ルーレットの画像が不正です。');
 const bytes=JSON.stringify({version:1,title:c.title,mode:c.mode,times:c.times,frames:c.frames});
 if(bytes.length>48*1024*1024)throw new Error('受信データが48MBを超えています。');
 const subtle=window.crypto?.subtle;
 if(!subtle&&typeof window.__memoryBackupDigest!=='function')throw new Error('受信データの検証機能を読み込めませんでした。');
 const digest=subtle
   ? Array.from(new Uint8Array(await subtle.digest('SHA-256',new TextEncoder().encode(bytes))),x=>x.toString(16).padStart(2,'0')).join('')
   : window.__memoryBackupDigest(bytes);
 const id='received-'+digest;
 const existing=await dbGetRaw(id);
 if(existing?.receivedRoulette&&Array.isArray(existing.frames)&&existing.frames.length){
   return {creation:existing,duplicate:true};
 }
 const now=Date.now();
 const record={...c,id,shareImported:true,receivedRoulette:true,receivedAt:now,createdAt:now,updatedAt:now,drawHistory:[]};
 await dbPut(record);
 const verify=await dbGetRaw(id);
 if(!verify?.receivedRoulette||verify.frames?.length!==record.frames.length)throw new Error('端末への保存結果を確認できませんでした。');
 return {creation:verify,duplicate:false};
}
async function importReceivedCreation(c,{persist=true}={}){
 if(!c?.shareImported||c.id!==null||!Array.isArray(c.frames)||c.frames.length<2)throw new Error('受信ルーレットが不正です。');
 if(!persist){preparePlay(c);return {saved:false,frameCount:c.frames.length};}
 const result=await saveReceivedCreation(c);
 preparePlay(result.creation);
 refreshReceivedList().catch(err=>console.warn('received list update failed',err));
 return {saved:true,id:result.creation.id,duplicate:result.duplicate,frameCount:c.frames.length};
}
window.__memoryReceiveImportCreation=importReceivedCreation;
let receivedRenderGeneration=0;
async function refreshReceivedList(){
 const generation=++receivedRenderGeneration;
 const list=document.getElementById('receivedList');
 const status=document.getElementById('receivedListStatus');
 const count=document.getElementById('homeReceivedCount');
 const received=(await dbAll()).filter(x=>x.receivedRoulette);
 if(generation!==receivedRenderGeneration)return;
 if(count)count.textContent=received.length?received.length+'件の受信ルーレット':'受け取ったルーレットを遊ぶ';
 if(!list)return;
 const fragment=document.createDocumentFragment();
 if(status)status.textContent=received.length?received.length+'件のルーレットが保存されています。':'受け取ったルーレットはまだありません。HTMLファイルを開くか、下から追加してください。';
 for(const x of received){
  const row=document.createElement('div');row.className='receivedCard';
  const photo=document.createElement('img');photo.alt='';photo.loading='lazy';
  photo.src=await creationPreview(x)||'./icons/memory-roulette-omikuji.png?v=memorybrand3';
  const info=document.createElement('div');info.className='receivedCardDetails';
  const title=document.createElement('strong');window.MemoryI18n.setCreationTitle(title,x,'友達からのルーレット');
  const meta=document.createElement('small');
  meta.textContent=new Date(x.receivedAt||x.createdAt).toLocaleString(window.MemoryI18n?.language||'ja-JP')+' ・ '+(x.frameCount||x.frames?.length||0)+'コマ';
  info.append(title,meta);
  const actions=document.createElement('div');actions.className='receivedCardActions';
  const play=document.createElement('button');play.type='button';play.className='primary';play.textContent='遊ぶ';
  play.addEventListener('click',async()=>{
   try{
    const saved=await dbGet(x.id);
    if(!saved?.frames?.length)throw new Error('画像が保存されていません。');
    unlockAudio();preparePlay(saved);
   }catch(err){if(status)status.textContent='再生できません：'+String(err?.message||err);}
  });
  const remove=document.createElement('button');remove.type='button';remove.className='danger';remove.textContent='削除';
  remove.addEventListener('click',async()=>{
   if(!confirm('受信したルーレットと抽選履歴を端末から削除しますか？'))return;
   try{await dbDelete(x.id);await refreshReceivedList();}
   catch(err){if(status)status.textContent='削除できませんでした：'+String(err?.message||err);}
  });
  actions.append(play,remove);row.append(photo,info,actions);
  window.MemoryI18n.localize(row);fragment.appendChild(row);
 }
 if(generation===receivedRenderGeneration)list.replaceChildren(fragment);
}
window.__memoryReceivedOnOpen=refreshReceivedList;
function rememberLastRoulette(x){if(!x?.id)return;try{localStorage.setItem(LAST_ROULETTE_KEY,x.id);}catch(e){}}
const creationSaves=new Map();
async function persistCreation(x){
  if(!x?.id||!Array.isArray(x.frames)||!x.frames.length)return;
  const previous=creationSaves.get(x.id)||Promise.resolve();
  const work=previous.catch(()=>{}).then(()=>dbPut(x));
  creationSaves.set(x.id,work);
  try{
    await work;
    rememberLastRoulette(x);
    refreshLibrary().catch(e=>console.error('roulette history refresh failed',e));
  }finally{
    if(creationSaves.get(x.id)===work)creationSaves.delete(x.id);
  }
}
async function persistCreationDraw(id,entry){
  await creationSaves.get(id)?.catch(()=>{});
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite');
    const store=tx.objectStore(STORE);
    const request=store.get(id);
    request.onsuccess=()=>{
      const saved=request.result;
      if(!saved)return;
      const history=Array.isArray(saved.drawHistory)?saved.drawHistory:[];
      const drawHistory=entry?[...history,entry].slice(-40):[];
      store.put({...saved,drawHistory,updatedAt:Date.now()});
    };
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
  });
}
async function dbAll(){const db=await openDB();return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).getAll();r.onsuccess=()=>res(r.result.sort((a,b)=>(b.updatedAt||b.createdAt)-(a.updatedAt||a.createdAt)));r.onerror=()=>rej(r.error)})}
async function dbDelete(id){
 const db=await openDB();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction([STORE,'deckMeta'],'readwrite');
  tx.objectStore(STORE).delete(id);
  tx.objectStore('deckMeta').delete(receivedDrawKey(id));
  tx.oncomplete=resolve;
  tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
 });
}
async function creationPreview(x){
  if(x?.frames?.[0])return x.frames[0];
  const id=x?.deckCandidateIds?.[0];
  if(!id)return '';
  try{return (await getDeckFrameRecords([id]))[0]?.imageData||'';}catch(e){return '';}
}
async function migrateDeckCreationStorageV2(){
  const all=await dbAll();
  for(const x of all){
    if(!x?.deckMode||x.storageFormat==='deck-ref-v1'||!Array.isArray(x.frames)||!x.frames.length||!Array.isArray(x.deckCandidateIds)||!x.deckCandidateIds.length)continue;
    try{
      const records=await getDeckFrameRecords(x.deckCandidateIds);
      if(records.length!==x.deckCandidateIds.length||records.some(fr=>!fr?.imageData))continue;
      await rawDbPut(serializeCreationForStorage({...x,storageFormat:'deck-ref-v1',frameCount:x.frames.length}));
    }catch(e){console.warn('roulette history migration skipped',e);}
  }
}
let libraryRenderGeneration=0;
async function refreshLibrary(){
  const generation=++libraryRenderGeneration;
  const all=(await dbAll()).filter(x=>!x.receivedRoulette);
  if(generation!==libraryRenderGeneration)return;
  const homeHistoryCount=$("homeHistoryCount");
  if(homeHistoryCount)homeHistoryCount.textContent=all.length?all.length+'件のルーレット':'まだありません';
  if(!all.length){library.innerHTML='<div class="note">まだ作ったルーレットはありません。</div>';return;}
  const rows=await Promise.all(all.map(async x=>({x,preview:await creationPreview(x)})));
  if(generation!==libraryRenderGeneration)return;
  library.replaceChildren();
  rows.forEach(({x,preview})=>{
    const count=Number(x.frameCount)||x.frames?.length||x.deckCandidateIds?.length||0;
    const el=document.createElement('div');
    el.className='saved';
    const thumb=preview||'./icons/memory-roulette-omikuji.png?v=memorybrand3';
    el.innerHTML=`<img src="${thumb}"><div class="savedMain"><div class="savedTitle"></div><div class="savedMeta">${x.mode==='omikuji'?'おみくじ':'通常ルーレット'} ・ ${new Date(x.updatedAt||x.createdAt).toLocaleString(window.MemoryI18n?.language||'ja-JP')} ・ ${count}枚</div><div class="savedBtns"><button class="primary open">遊ぶ</button><button class="secondary renameToggle">名前変更</button><button class="danger del">削除</button></div><div class="renameRow" style="display:none"><input type="text" value=""><button class="secondary saveName">保存</button></div></div>`;
    window.MemoryI18n.setCreationTitle(el.querySelector('.savedTitle'),x,'ルーレット');
    el.querySelector('.renameRow input').value=x.title;
    el.querySelector('.open').onclick=async()=>{
      unlockAudio();
      const loaded=await dbGet(x.id);
      if(!loaded?.frames?.length){
        alert('このルーレットの元になった保存済み動画データが削除されているため、再生できません。履歴自体は削除できます。');
        return;
      }
      preparePlay(loaded);
    };
    el.querySelector('.renameToggle').onclick=()=>{const row=el.querySelector('.renameRow');row.style.display=row.style.display==='none'?'flex':'none';};
    el.querySelector('.saveName').onclick=async()=>{const nx=(el.querySelector('.renameRow input').value||'').trim();if(!nx)return;x.title=nx;x.updatedAt=Date.now();await dbPut(x);refreshLibrary();};
    el.querySelector('.del').onclick=async()=>{if(confirm('削除しますか？')){await dbDelete(x.id);refreshLibrary();}};
    window.MemoryI18n.localize(el);library.appendChild(el);
  });
}
let audioCtx=null,audioResumePromise=null,audioGeneration=0;
const activeTones=new Set();
function ensureAudio(){
if(!audioCtx){ const Ctx=window.AudioContext||window.webkitAudioContext; if(Ctx) audioCtx=new Ctx(); }
if(audioCtx?.state==='suspended'&&!audioResumePromise){
  audioResumePromise=Promise.resolve(audioCtx.resume()).catch(err=>console.warn('audio resume failed',err))
    .finally(()=>{audioResumePromise=null;});
}
return !!audioCtx;
}
function withRouletteAudio(action){
  if(!primed||!ensureAudio())return;
  if(audioCtx.state==='running'){action();return;}
  const generation=audioGeneration;
  audioResumePromise?.then(()=>{
    if(generation===audioGeneration&&audioCtx.state==='running')action();
  }).catch(err=>console.warn('roulette audio failed',err));
}
function tone(freq,dur,when=0,vol=.09,type='triangle'){
if(!audioCtx||audioCtx.state!=='running') return;
const now=audioCtx.currentTime+when, osc=audioCtx.createOscillator(), gain=audioCtx.createGain();
osc.type=type; osc.frequency.setValueAtTime(freq,now);
gain.gain.setValueAtTime(.0001,now); gain.gain.exponentialRampToValueAtTime(vol,now+.015); gain.gain.exponentialRampToValueAtTime(.0001,now+dur);
osc.connect(gain).connect(audioCtx.destination);
activeTones.add(osc);
osc.addEventListener('ended',()=>{activeTones.delete(osc);osc.disconnect();gain.disconnect();},{once:true});
osc.start(now); osc.stop(now+dur+.03);
}
// Prime audio while the video picker is opened by a genuine user gesture.
// Extraction finishes asynchronously, so unlocking only at the first STOP is too late:
// the very first deluxe drum roll would otherwise be silent.
function primeRouletteAudio(){ primed=true; ensureAudio(); }
for(const input of [fileInput,$('receivedImportFile'),$('shareImportFile')]){
  input?.addEventListener('click',primeRouletteAudio);
}
function unlockAudio(){ primeRouletteAudio(); }
function playSound(name){
const seq={start:[[523,.14,0],[659,.16,.10],[784,.22,.22]],'吉':[[523,.20,0],[659,.24,.13],[784,.34,.30],[1047,.48,.48]],'小吉':[[587,.20,0],[698,.24,.13],[784,.34,.30],[988,.48,.48]],'中吉':[[659,.20,0],[784,.24,.13],[988,.34,.30],[1175,.50,.48]],'末吉':[[494,.20,0],[587,.24,.13],[698,.34,.30],[784,.48,.48]],'凶':[[466,.28,0],[392,.32,.20],[330,.50,.46]],'大凶':[[392,.32,0],[330,.38,.24],[262,.62,.54]],'大吉':[[523,.16,0],[659,.16,.11],[784,.18,.22],[1047,.24,.34],[1319,.38,.52],[1568,.65,.78]],'大大吉':[[659,.14,0],[784,.14,.09],[1047,.16,.18],[1319,.18,.28],[1568,.22,.40],[2093,.42,.58],[2637,.58,.78]]}[name]||[[523,.2,0]];
withRouletteAudio(()=>seq.forEach(([f,d,w],i)=>tone(f,d,w,(name==='大吉'||name==='大大吉')?.12:.08,i%2?'sine':'triangle')));
}
function updatePlayStageAspect(x){
stage.classList.remove('stageLandscape');
stage.style.removeProperty('aspect-ratio');
// A mixed deck must never use a landscape stage when it contains portrait frames.
// Portrait is intentionally preferred so vertical memories stay large and readable.
if(x?.deckPreferPortrait)return;
if(x?.deckMode&&x?.deckAllLandscape===false)return;
const src=x?.frames?.[0];
if(typeof src!=='string'||!src)return;
const probe=new Image();
probe.onload=()=>{
  if(activeCreation!==x)return;
  const w=probe.naturalWidth,h=probe.naturalHeight;
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return;
  if(w/h>1.12){
    stage.classList.add('stageLandscape');
    stage.style.aspectRatio=w+' / '+h;
  }
};
probe.onerror=()=>{probe.onload=null;};
probe.src=src;
}
let wheelActive=false;
let pendingStop=null;
let pendingWheelStart=null;
const localWheelDrawStates=new WeakMap();

function preparePlay(x){
  cancelRouletteSpin();
  window.__memoryNavigate?.('play');
  if(x.shareImported&&!receivedDrawStates.has(x)){
    receivedDrawStates.set(x,newFrameDrawState(x));
  }
  rememberLastRoulette(x);
  activeCreation=x; currentIndex=0;
  setClassicRouletteAction('もう一度回す');
  updatePlayStageAspect(x);
  playSection.style.display='block';
  fortuneBadge.style.display='none'; resultCard.style.display='none';
  playImage.src=x.frames[0];
  window.__memoryOnRoulettePrepared?.(x);
  playSection.scrollIntoView({behavior:'smooth'});
  startRun();
}

function showRandom(){
  const arr=activeCreation.frames;
  if(!arr?.length)return;
  let n=currentIndex;
  while(arr.length>1&&n===currentIndex)n=Math.floor(Math.random()*arr.length);
  currentIndex=n;
  playImage.src=arr[n];
  window.__memoryShareOnFrame?.(n);
}
function startRun(withSound=true){
  if(running||!activeCreation?.frames?.length)return;
  clearCelebration();
  running=true;
  window.__memoryShareOnStarted?.(activeCreation);
  window.__memoryOnRouletteStarted?.();
  fortuneBadge.style.display='none'; resultCard.style.display='none';
  clearInterval(timer); timer=null;
  wheelActive=rouletteDisplayEl.value==='reel';
  if(wheelActive){
    const focused=classicRouletteAction&&document.activeElement===classicRouletteAction;
    startPhotoWheel(activeCreation);
    if(focused)$('photoWheelAction')?.focus();
  }else{
    setClassicRouletteAction('ストップ');
    stage.classList.add('pulse');
    rouletteBadge.style.display='block'; rouletteBadge.textContent='タップでストップ';
    tapHint.textContent='画像をタップすると止まります';
    showRandom();
    timer=setInterval(showRandom,75);
  }
  if(withSound)playSound('start');
}
function setClassicRouletteAction(label){
  if(!classicRouletteAction)return;
  classicRouletteAction.setAttribute('aria-label',label);
  window.MemoryI18n?.localize(classicRouletteAction);
  classicRouletteAction.hidden=false;
}

function newFrameDrawState(creation){
  const ids=creation.frames.map((_,index)=>index);
  return {remainingIds:shuffle(ids),universeIds:ids,cycle:1};
}
function getDrawOrder(state,ids){
  if(!state.remainingIds.length){
    state.remainingIds=shuffle(ids);
    state.universeIds=ids.slice();
    state.cycle=(state.cycle||1)+1;
  }
  return state.remainingIds;
}
function drawNextRouletteCandidate(state, ids, visible){
  const order=getDrawOrder(state,ids);
  const position=visible ? order.findIndex(id=>visible.has(id)) : 0;
  return position<0 ? undefined : order.splice(position,1)[0];
}
function localWheelDrawState(creation){
  if(!localWheelDrawStates.has(creation))localWheelDrawStates.set(creation,newFrameDrawState(creation));
  return localWheelDrawStates.get(creation);
}
function startPhotoWheel(creation){
  tapHint.textContent='';
  if(creation.receivedRoulette&&creation.id){
    photoWheel.waiting(creation.frames);
    const request=readReceivedDrawState(creation);
    pendingWheelStart=request;
    request.then(()=>{
      if(pendingWheelStart!==request)return;
      pendingWheelStart=null;
      photoWheel.start(creation.frames);
    });
    return;
  }
  photoWheel.start(creation.frames);
}
async function readReceivedDrawState(creation){
  const state=receivedDrawStates.get(creation);
  try{
    const db=await openDB();
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('deckMeta').objectStore('deckMeta').get(receivedDrawKey(creation.id));
      request.onsuccess=()=>{
        const saved=request.result?.value;
        if(saved){
          getDrawOrder(saved,state.universeIds);
          receivedDrawStates.set(creation,saved);
        }
        resolve(saved||state);
      };
      request.onerror=()=>reject(request.error);
    });
  }catch(err){
    console.warn('received roulette draw state read failed',err);
    return state;
  }
}
function drawReceivedCandidate(creation,visible){
 const memoryState=receivedDrawStates.get(creation);
 const ids=memoryState.universeIds;
 const drawInMemory=()=>drawNextRouletteCandidate(memoryState,ids,visible);
 if(!creation.receivedRoulette||!creation.id)return drawInMemory();

 return openDB().then(db=>new Promise((resolve,reject)=>{
  const tx=db.transaction([STORE,'deckMeta'],'readwrite');
  const meta=tx.objectStore('deckMeta');
  const key=receivedDrawKey(creation.id);
  let result;
  const exists=tx.objectStore(STORE).getKey(creation.id);
  exists.onsuccess=()=>{
   if(exists.result===undefined)return;
   const request=meta.get(key);
   request.onsuccess=()=>{
    // A wheel that already displayed the first frame of a new cycle must
    // continue from the same shuffled order when it commits that draw.
    const saved=request.result?.value;
    const state=saved&&(!visible||saved.cycle>=memoryState.cycle)
      ? saved : {...memoryState,remainingIds:memoryState.remainingIds.slice()};
    result={state,index:drawNextRouletteCandidate(state,ids,visible)};
    if(result.index!==undefined)meta.put({key,value:state,updatedAt:Date.now()});
   };
  };
  tx.oncomplete=()=>{
   if(result)receivedDrawStates.set(creation,result.state);
   resolve(result ? result.index : drawInMemory());
  };
  tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));
 })).catch(err=>{
  console.warn('received roulette draw state save failed',err);
  return drawInMemory();
 });
}

function stopRouletteAtResult(showResult,onWheelLanded){
  if(!running||pendingStop||pendingWheelStart)return;
  const creation=activeCreation;
  const wheel=wheelActive,token={};
  const wheelControl=$('photoWheelAction');
  const wheelControlFocused=wheel&&document.activeElement===wheelControl;
  const requestedAt=performance.now();
  pendingStop=token;
  const isCurrent=()=>pendingStop===token&&activeCreation===creation;
  clearInterval(timer); timer=null;
  stage.classList.remove('pulse');
  if(wheel)photoWheel.hold();
  const finish=index=>{
    if(!isCurrent())return;
    pendingStop=null;
    running=wheelActive=false;
    if(wheel)photoWheel.hide();
    setClassicRouletteAction('もう一度回す');
    const focused=document.activeElement;
    if(wheelControlFocused&&(focused===document.body||focused===wheelControl||!focused))classicRouletteAction?.focus();
    if(Number.isInteger(index)&&index>=0&&index<creation.frames.length){
      currentIndex=index;
      playImage.src=creation.frames[index];
    }
    showResult();
  };
  const recover=error=>{
    if(error)console.error('roulette stop failed',error);
    if(!isCurrent())return;
    cancelRouletteSpin();
    startRun(false);
  };
  const choose=()=>{
    if(creation.shareImported)return drawReceivedCandidate(creation);
    if(window.__memoryDeckIsLiveCreation?.(creation))return window.__memoryDeckResolveStop(creation,isCurrent);
    if(wheel||creation.deckMode){
      const state=localWheelDrawState(creation);
      return drawNextRouletteCandidate(state,state.universeIds);
    }
    return currentIndex;
  };
  Promise.resolve().then(choose).then(selected=>{
    if(!isCurrent())return;
    if(selected===null){
      cancelRouletteSpin();
      alert('抽選できる写真がありません。使う動画を選び直してください。');
      window.__memoryBackFromPlay?.();
      return;
    }
    if(!Number.isInteger(selected)||!creation.frames[selected]){recover();return;}
    if(!wheel){finish(selected);return;}
    photoWheel.stop(selected,()=>{
      if(!isCurrent())return;
      try{onWheelLanded?.();}catch(error){console.error('roulette landing feedback failed',error);}
      playImage.src=creation.frames[selected];
      playImage.decode().catch(()=>{}).then(()=>finish(selected)).catch(recover);
    },requestedAt);
  }).catch(recover);
}

function cancelRouletteSpin(){
  pendingStop=pendingWheelStart=null;
  audioGeneration++;
  clearCelebration();
  running=wheelActive=false;
  clearInterval(timer); timer=null;
  photoWheel.hide();
  if(activeCreation)setClassicRouletteAction('もう一度回す');
  stage.classList.remove('pulse');
}
function stopRun(){stopRouletteAtResult(showStoppedRoulette);}
function showStoppedRoulette(){
if(activeCreation.mode==='omikuji'){
  const baseFortune=!activeCreation?.shareImported&&window.__babyLabForcedSpecial==='reversal'?'大凶':drawFortune();
  const resolved=typeof window.__memoryResolveStoppedFortune==='function'
    ? window.__memoryResolveStoppedFortune(baseFortune)
    : baseFortune;
  const f=resolved||baseFortune;
  if(Array.isArray(activeCreation.fortunes))activeCreation.fortunes[currentIndex]=f;
  fortuneBadge.style.display='block'; setLocalizedResultText(fortuneBadge,(FORTUNE_ICONS[f]||'🎴')+' '+f); fortuneBadge.style.color=FORTUNE_COLORS[f]||'#700';
  resultCard.style.display='block'; resultText.dataset.fortune=f; setLocalizedResultText(resultText,f); resultText.style.color=FORTUNE_COLORS[f]||'#700'; setLocalizedResultText(message,FORTUNE_MESSAGES[f]||'');
  rouletteBadge.style.display='none'; if(f==='大吉') celebrate(); else playSound(f);
}else{
  rouletteBadge.style.display='block'; setLocalizedResultText(rouletteBadge,'この瞬間！'); playSound('吉');
}
tapHint.textContent='画像をもう一度タップすると再開します';
if(activeCreation?.deckMode){
  const sourceId=activeCreation.deckSourceIds?.[currentIndex];
  if(sourceId)window.__memoryDeckRecordDraw?.(sourceId);
}
window.__memoryShareOnStopped?.({index:currentIndex,fortune:activeCreation.mode==='omikuji'?resultText.dataset.fortune:null,mode:activeCreation.mode});
window.__memoryOnRouletteStopped?.();
}
let celebrationTimer,confettiTimer;
function clearCelebration(){
  clearTimeout(celebrationTimer);
  clearTimeout(confettiTimer);
  bigOverlay.classList.remove('show');
  document.querySelectorAll('.confetti').forEach(el=>el.remove());
}
function celebrate(){
  clearCelebration();
  void bigOverlay.offsetWidth;
  bigOverlay.classList.add('show');
  const palette=['#ffd700','#fff0a0','#fff','#ff5a61','#ff9d00'];
  for(let i=0;i<90;i++){
    const element=document.createElement('div');
    element.className='confetti';
    element.style.left=Math.random()*100+'vw';
    element.style.width=7+Math.random()*9+'px';
    element.style.height=10+Math.random()*18+'px';
    element.style.background=palette[Math.floor(Math.random()*palette.length)];
    element.style.animationDuration=1.8+Math.random()*1.6+'s';
    element.style.animationDelay=Math.random()*.3+'s';
    document.body.appendChild(element);
  }
  navigator.vibrate?.([100,60,140,70,260]);
  playSound('大吉');
  celebrationTimer=setTimeout(()=>bigOverlay.classList.remove('show'),2500);
  confettiTimer=setTimeout(()=>document.querySelectorAll('.confetti').forEach(el=>el.remove()),3800);
}
fileInput.addEventListener('change',()=>{
  if(!fileInput.files?.length)return;
  if(legacyExtractionActive||window.__memoryDeckIsBusy?.()){
    alert('別の動画分析またはバックアップ・復元が実行中です');
    fileInput.value='';
    return;
  }
  window.__memoryNavigate?.('create');
  currentCreation=null;
  if(typeof window.__memoryDeckHandleFiles==='function'){
    window.__memoryDeckHandleFiles(Array.from(fileInput.files)).catch(err=>{
      alert(err?.message||String(err));
      fileInput.value='';
    });
    return;
  }
  extractFromCurrentFile();
});
reextractBtn.addEventListener('click',()=>{ if(lastFile&&!legacyExtractionActive){ currentCreation=null; extractFromCurrentFile(); } });
playBtn.addEventListener('click',()=>{ if(!selectedFrames.length) return; unlockAudio(); currentCreation=makeCreation(); persistCreation(currentCreation).catch(e=>console.error('roulette history save failed',e)); preparePlay(currentCreation); });
function activateRouletteStage(){
  if(!primed)unlockAudio();
  if(running)stopRun();
  else startRun();
}
classicRouletteAction?.addEventListener('click',activateRouletteStage);
classicRouletteAction?.addEventListener('keydown',event=>{
  if(event.repeat&&(event.key==='Enter'||event.key===' '))event.preventDefault();
});
if(!classicRouletteAction)stage.addEventListener('pointerdown',e=>{
  if(e.target.closest('button,a,input,label,select,textarea,[role="button"]'))return;
  e.preventDefault();activateRouletteStage();
},{passive:false});
// Abandoning a spin does not count as stopping/drawing a result.
function exitRoulette(){
  const interrupted=running;
  cancelRouletteSpin();
  window.__memoryStopRouletteEffects?.();
  window.__memoryOnRouletteExit?.();
  document.querySelectorAll('.confetti').forEach(e=>e.remove());
  bigOverlay.classList.remove('show','deluxe');
  if(interrupted){
    rouletteBadge.style.display='block';
    rouletteBadge.textContent='タップで再開';
    tapHint.textContent='画像をタップすると再開します';
  }
  // Also stop oscillators already queued on the Web Audio timeline.
  for(const osc of activeTones){try{osc.stop();}catch(e){}}
  activeTones.clear();
  try{navigator.vibrate?.(0);}catch(e){}
  try{audioCtx?.suspend().catch(()=>{});}catch(e){}
}
window.__memoryExitRoulette=exitRoulette;
window.__memoryShareGetActiveCreation=()=>activeCreation;
window.__memoryShareGetCurrentIndex=()=>currentIndex;
window.__memoryShareLoadCreation=x=>{
  if(!x?.shareImported||x.id!==null||!Array.isArray(x.frames)||x.frames.length<2)return;
  preparePlay(x);
};
window.__memoryShareGetReceivedCreation=()=>activeCreation?.receivedRoulette?activeCreation:null;
$('backBtn').addEventListener('click',()=>{
  if(window.__memoryBackFromPlay)window.__memoryBackFromPlay();
  else{exitRoulette();window.__memoryNavigate?.('home');}
});
async function restoreLastRouletteAfterReload(){
  if(location.hash!=='#play'||activeCreation?.frames?.length)return;
  try{
    let saved=null,lastId=null;
    try{lastId=localStorage.getItem(LAST_ROULETTE_KEY);}catch(e){}
    if(lastId)saved=await dbGet(lastId);
    if(!saved){const all=await dbAll();saved=all[0]?.id?await dbGet(all[0].id):null;}
    if(location.hash!=='#play'||activeCreation?.frames?.length)return;
    if(saved?.frames?.length){preparePlay(saved);return;}
  }catch(e){console.error('last roulette restore failed',e);}
  if(location.hash==='#play'&&!activeCreation?.frames?.length)window.__memoryNavigate?.('home',{replace:true});
}
updatePreviewMeta();
window.__memoryHistoryMigrationPromise=migrateDeckCreationStorageV2();
window.__memorySettingsReady=restoreDurablePublicSettings();
window.__memoryHistoryMigrationPromise.then(()=>Promise.all([refreshLibrary(),refreshReceivedList()])).catch(e=>{console.warn('roulette history migration failed',e);refreshLibrary();refreshReceivedList();});
window.addEventListener('DOMContentLoaded',()=>setTimeout(()=>{
  window.__memorySettingsReady.then(()=>restoreLastRouletteAfterReload());
},0));
if(!isRouletteExperiment()&&'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
