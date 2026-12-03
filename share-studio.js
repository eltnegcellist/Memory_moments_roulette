/* Share Studio: local-only exports; no PWA share-target, network or cloud upload. */
(()=>{
'use strict';
const byId=id=>document.getElementById(id);
const BASE=new URL('./', document.baseURI).href;
const LIMIT=120, MAX_BYTES=48*1024*1024;
const panel=byId('shareSection'), output=byId('shareOutput'), status=byId('shareStatus');
let outputOpener=null;
if(!panel)return;
const editor=byId('sharePrivacyEditor'), canvas=byId('sharePrivacyCanvas');
const pctx=canvas.getContext('2d');
let latest=null, recorded=null, recording=null, editorSource=null, favoritePhoto=null;
let editIndex=0, marks=[], chosen='🐻', maskSize=.27, outputFile=null;
let activeExport=null,editorRenderToken=0;
let savedSelection=null, shareFromPlayer=false, shareSelectToken=0;
let simpleHtml=null, simpleZip=null, simpleExportToken=0;
let simpleExportAbort=null;
let selectedStopIndex=null, selectedDraw=null, frameGridPage=0;
const FRAME_PAGE_SIZE=30;
const savedGallery=byId('shareSavedGallery');
const pickerStatus=byId('sharePickerStatus');
const message=(s)=>{
 status.textContent=s||'';
 // GIF privacy export happens inside the GIF page, not the roulette sharing page.
 if(editorSource?.kind==='gif'){
  const gifStatus=byId('labGifStatus');
  if(gifStatus){gifStatus.style.display='block';gifStatus.textContent=s||'';}
 }
};
const editorMessage=(s)=>{byId('sharePrivacyStatus').textContent=s||'';};
const stopPicker=byId('shareStopPicker');
const getCreation=()=>savedSelection||(shareFromPlayer?window.__memoryShareGetActiveCreation?.():null);
function shareStopIndex(c){
 const count=c?.frames?.length||0;
 if(Number.isInteger(selectedStopIndex)&&selectedStopIndex>=0&&selectedStopIndex<count)return selectedStopIndex;
 if(shareFromPlayer&&c===window.__memoryShareGetActiveCreation?.()){
  const index=window.__memoryShareGetCurrentIndex?.();
  if(Number.isInteger(index)&&index>=0&&index<count)return index;
 }
 const draws=Array.isArray(c?.drawHistory)?c.drawHistory:[];
 for(let i=draws.length-1;i>=0;i--){
  const index=draws[i]?.index;
  if(Number.isInteger(index)&&index>=0&&index<count)return index;
 }
 return 0;
}
function shareStopFortune(c,index){
 if(selectedDraw?.index===index&&(selectedDraw.displayFortune||selectedDraw.fortune))return selectedDraw.displayFortune||selectedDraw.fortune;
 const draws=Array.isArray(c?.drawHistory)?c.drawHistory:[];
 for(let i=draws.length-1;i>=0;i--){
  if(draws[i]?.index===index&&(draws[i].displayFortune||draws[i].fortune))return draws[i].displayFortune||draws[i].fortune;
 }
 if(shareFromPlayer&&recorded?.source===c&&recorded.stopIndex===index&&recorded.fortune)return recorded.fortune;
 return c?.fortunes?.[index]||null;
}
const stickerColors={'🐻':'#e8b886','🐱':'#f6c89e','🌸':'#ffe0e9','⭐':'#fff4a7','🔒':'#c6daee'};
function ready(blob,name,label){
 if(activeExport?.signal.aborted)return;
 if(blob.size>MAX_BYTES)throw new Error('共有データが大きすぎます（48MB上限）。動画数を減らしてください。');
 // Chromium Android checks the MIME type by exact string match. Keep HTML UTF-8
 // bytes intact, but send the file with the permitted text/html media type.
 const fileType=/\.html?$/i.test(name)?'text/html':(blob.type||'application/octet-stream');
 outputFile=new File([blob],name,{type:fileType});
 window.MemoryI18n.setMessage(byId('shareOutputLabel'),'{0}（{1}KB）',
   () => window.MemoryI18n.translate(label),Math.max(1,Math.ceil(blob.size/1024)));
 byId('shareOutputSave').textContent=typeof window.showSaveFilePicker==='function'?'保存先を選んで保存':'↓ 端末に保存';
 const isBundle=/\.(?:html|zip)$/i.test(name);
 const supported=!!(navigator.share&&navigator.canShare?.({files:[outputFile]}));
 byId('shareOutputSend').hidden=false;
 byId('shareOutputSend').disabled=isBundle&&!supported;
 byId('shareOutputSend').textContent=isBundle?'LINEなどへ直接共有':(supported?'共有先を選ぶ':'送るために端末へ保存');
 byId('shareOutputHelp').textContent=supported
  ?(isBundle?'ZIP/HTMLファイルのみをAndroidの共有画面へ渡します。LINEなどの送り先を選択してください。添付されるかは相手のアプリに依存します。':'送信する前に共有内容と送信相手を確認してください。')
  :'このブラウザーではファイルの直接共有が利用できません。Chromeで開き直してお試しください。端末保存も利用できます。';
 output.hidden=false;
 message('ファイルができました。保存か送信を選んでください。');
 byId('shareOutputSave').focus();
}
function closeOutput(){
 output.hidden=true;
 outputOpener?.focus();
 outputOpener=null;
}
function clearOutput(){
 activeExport?.abort();
 outputFile=null;
 outputOpener=null;
 output.hidden=true;
}
window.addEventListener('hashchange',clearOutput);
function clearSimpleExports(){
 ++simpleExportToken;
 simpleExportAbort?.abort();
 simpleExportAbort=null;
 simpleHtml=simpleZip=null;
}
window.__memoryShareOnClose=()=>{
 clearSimpleExports();
 clearOutput();
};
byId('shareOutputClose').addEventListener('click',closeOutput);
output.addEventListener('click',e=>{if(e.target===output)closeOutput();});
document.addEventListener('keydown',e=>{
 if(output.hidden||!output.getClientRects().length||document.querySelector('.mediaSaveFallback'))return;
 if(e.key==='Escape'){e.preventDefault();closeOutput();return;}
 if(e.key!=='Tab')return;
 const controls=[...output.querySelectorAll('button:not(:disabled):not([hidden])')];
 const first=controls[0],last=controls.at(-1);
 if(!output.contains(document.activeElement)||document.activeElement===(e.shiftKey?first:last)){
  e.preventDefault();
  (e.shiftKey?last:first)?.focus();
 }
});
byId('shareOutputSave').addEventListener('click',async()=>{
 if(!outputFile)return;
 const file=outputFile;
 try{
  const saved=await window.__memorySaveMediaFile(file,file.name);
  if(saved.mode==='cancelled')return;
  closeOutput();
  message(saved.mode==='picker'?'選択したフォルダへ保存しました。':(saved.warning||'ダウンロードを開始しました。'));
 }catch(err){message(err?.message||'端末へ保存できませんでした。');}
});
byId('shareOutputSend').addEventListener('click',async()=>{
 if(!outputFile)return;
 const file=outputFile;
 const isBundle=/\.(?:html|zip)$/i.test(file.name);
 if(!navigator.share||!navigator.canShare?.({files:[file]})){
   if(isBundle){
     byId('shareOutputHelp').textContent='このブラウザーからのファイル直接共有は利用できません。Android Chromeで開き直してお試しください。';
     return;
   }
   const saved=await window.__memorySaveMediaFile(file,file.name);
   if(saved.mode==='cancelled')return;
   closeOutput();
   message(saved.mode==='picker'?'選択したフォルダへ保存しました。LINEからファイルを添付してください。':(saved.warning||'ダウンロードを開始しました。LINEからファイルを添付してください。'));
   return;
 }
 try{
   // ZIP/HTML must be sent as an actual attachment. Sending a title/text/URL
   // alongside it makes some Android share targets treat the intent as text.
   // Trigger navigator.share directly from the click handler (user activation).
   const data=isBundle?{files:[file]}:{files:[file],title:window.MemoryI18n.t('思い出ルーレットおみくじ'),
     text:window.MemoryI18n.t('自分の動画から作った思い出ルーレット ')+BASE};
   await navigator.share(data);
   closeOutput();
 }catch(err){
   if(err?.name==='AbortError')return;
   const kind=typeof err?.name==='string' ? err.name : 'UnknownError';
   const detail=typeof err?.message==='string' ? err.message.slice(0,150) : '';
   const diagnosis=kind==='NotAllowedError'?'ブラウザーの共有権限や画面の制限が考えられます。Chromeで開いてお試しください。':
     kind==='DataError'?'ファイルを共有先に引き渡せなかった可能性があります。':
     kind==='TypeError'?'ブラウザーがこのファイル形式を共有対象として受け付けていません。':
     '共有先のアプリやブラウザーがファイルを受け取れなかった可能性があります。';
   window.MemoryI18n.setMessage(byId('shareOutputHelp'),'ZIP/HTMLの直接共有に失敗しました（{0}）。{1}',
     kind,() => window.MemoryI18n.t(diagnosis)+(detail?' '+window.MemoryI18n.format('詳細: {0}',window.MemoryI18n.errorDetail(detail)):''));
 }
});
function snapshot(){
 const c=getCreation();
 if(!c||!Array.isArray(c.frames)||!c.frames.length)throw new Error('共有するルーレットを選んでください。');
 return c;
}
function packRoulette(c,frames){
 if(!Array.isArray(frames)||frames.length<2||frames.length>LIMIT)throw new Error('共有できるコマ数は2〜120枚です。動画の選択数を減らしてください。');
 const allowed=/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/;
 let total=0;
 for(const frame of frames){
   if(typeof frame!=='string'||!allowed.test(frame))throw new Error('共有できない画像形式が含まれます。');
   total+=frame.length;
   if(frame.length>7*1024*1024||total>MAX_BYTES)throw new Error('画像が大きすぎます。共有対象を減らしてください。');
 }
 const data={format:'memory-moments-playable',version:1,title:String(c.title||'思い出ルーレット').slice(0,100),
  mode:c.mode==='roulette'?'roulette':'omikuji',
  times:frames.map((_,i)=>Number(c.times?.[i])||0),
  frames};
 const bytes=JSON.stringify(data);
 if(bytes.length>MAX_BYTES)throw new Error('共有ファイルが48MBを超えます。');
 return new Blob([bytes],{type:'application/json'});
}
function htmlBundleAppUrl(){
 // Derive the stable Pages project host from a branch-preview host without
 // baking private repository or deployment hostnames into the shipped bundle.
 const parts=location.hostname.split('.');
 if(parts.length>=3&&parts.at(-2)==='pages'&&parts.at(-1)==='dev')
  return location.protocol+'//'+parts.at(-3)+'.pages.dev/';
 return new URL('.',location.href).href;
}
async function makeHtmlBundle(c,frames,signal){
 checkExport(signal);
 const packed=packRoulette(c,frames);
 if(!globalThis.crypto?.getRandomValues)throw new Error('安全な生成にはHTTPSが必要です。');
 const random=new Uint8Array(16);crypto.getRandomValues(random);
 const session='mmr-html-'+Array.from(random,b=>b.toString(16).padStart(2,'0')).join('');
 const config={appUrl:htmlBundleAppUrl(),session};
 const escaped=s=>s.replace(/</g,'\\u003c');
 const template="<!doctype html>\n<html lang=\"ja\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\"><meta name=\"referrer\" content=\"no-referrer\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'\">\n<title>思い出ルーレットを開く</title>\n<style>\n*{box-sizing:border-box}body{margin:0;background:#fff7ef;color:#3a2b32;font-family:system-ui,sans-serif}\nheader{background:linear-gradient(110deg,#f5bed0,#ffe0af);padding:16px;text-align:center}\nh1{font-size:19px;margin:0 0 6px}p{font-size:14px;line-height:1.65;margin:6px 0}\nmain{padding:16px;max-width:560px;margin:auto}\n#status{padding:15px;margin:12px 0;background:white;border-radius:12px;line-height:1.6}\nbutton{display:block;padding:14px 18px;border:1px solid #e49bb8;border-radius:12px;background:#fff;color:#682e4d;font-weight:700;font-size:15px;width:100%;margin:10px 0}\n#openapp{background:#ce3e76;color:white;border:0;min-height:56px}#openapp[hidden]{display:none!important}\ndetails{margin:24px 0;color:#715564;font-size:13px}summary{cursor:pointer}\n</style></head><body>\n<header><h1>🎲 思い出ルーレット</h1><p>受け取ったルーレットをアプリで開きます。</p></header>\n<main>\n<div id=\"status\" role=\"status\" aria-live=\"polite\">思い出ルーレットを起動しています…</div>\n<button id=\"openapp\" type=\"button\" hidden>思い出ルーレットを開く</button>\n<p>写真はこのHTMLファイル内にあります。外部サーバーにはアップロードしません。再生と履歴保存は既存のWebアプリで行います。</p>\n<details><summary>アプリを開けない場合</summary><p>起動が制限されるときは上のボタンを押してください。認証が必要な場合はログインを完了してください。接続ができないときは下のファイルをアプリの「友達からもらったルーレット」から読み込めます。</p><button id=\"fallback\" type=\"button\">受信ファイル（.mmrplay）を保存</button></details>\n</main>\n<script id=\"cfg\" type=\"application/json\">%%MMR_CONFIG_JSON%%</script>\n<script id=\"data\" type=\"application/json\">%%MMR_PAYLOAD_JSON%%</script>\n<script>\n(function(){\n'use strict';\nconst status=document.getElementById('status');\nconst openBtn=document.getElementById('openapp');\nlet config,payload,app;\ntry{\n config=JSON.parse(document.getElementById('cfg').textContent);\n payload=JSON.parse(document.getElementById('data').textContent);\n app=new URL(config.appUrl);\n if(!/^https?:$/.test(app.protocol)||!/^mmr-html-[a-f0-9]{32}$/.test(config.session)||\n    payload.format!=='memory-moments-playable'||payload.version!==1)throw Error('形式が不正です');\n}catch(err){\n status.textContent='ファイルが不正です：'+String(err.message||err);\n return;\n}\ndocument.getElementById('fallback').addEventListener('click',function(){\n const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});\n const url=URL.createObjectURL(blob),a=document.createElement('a');\n a.href=url;a.download='received-memory-roulette.mmrplay';\n document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url)},2000);\n});\nlet popup=null,complete=false,timeout=null;\nfunction appLink(){\n const url=new URL(app.href);\n url.searchParams.set('mmr_html','1');\n url.searchParams.set('mmr_session',config.session);\n url.searchParams.set('mmr_transport','opener');\n url.hash='receive';\n return url.href;\n}\nfunction showManual(reason){\n if(complete)return;\n openBtn.hidden=false;\n status.textContent=reason;\n}\nfunction launch(isAutomatic){\n if(complete)return;\n let opened=null;\n try{opened=window.open(appLink(),'_blank');}catch(err){}\n if(!opened){\n  showManual('ブラウザーがアプリの自動起動を制限しました。「思い出ルーレットを開く」を押してください。');\n  return;\n }\n popup=opened;\n openBtn.hidden=true;\n status.textContent=isAutomatic?'既存アプリを起動しました。アプリの画面に移動してください。':'既存アプリを開きました。認証が必要な場合はログインしてください。';\n clearTimeout(timeout);\n timeout=setTimeout(function(){\n  if(!complete)showManual('アプリがまだ写真を受け取れていません。「思い出ルーレットを開く」を押して再試行できます。認証中の場合はログインを完了してください。');\n },8000);\n}\nopenBtn.addEventListener('click',function(){launch(false);});\nwindow.addEventListener('message',function(event){\n if(event.origin!==app.origin||event.source!==popup||!event.data||event.data.session!==config.session)return;\n if(event.data.kind==='MMR_HTML_READY'){\n  if(complete)return;\n  status.textContent='写真を既存アプリに引き継いでいます…';\n  event.source.postMessage({kind:'MMR_HTML_IMPORT',session:config.session,playable:payload},app.origin);\n }else if(event.data.kind==='MMR_HTML_IMPORTED'){\n  if(event.data.saved){\n   complete=true;clearTimeout(timeout);openBtn.hidden=true;\n   status.textContent='思い出ルーレットに保存しました。開いたアプリで遊べます。次回からは「友達からもらったルーレット」から再生できます。';\n  }else{\n   showManual('アプリでの履歴保存が完了していません。「思い出ルーレットを開く」から再試行してください。');\n  }\n }else if(event.data.kind==='MMR_HTML_ERROR'){\n  showManual('受信できませんでした：'+String(event.data.reason||'不明なエラー')+'。もう一度アプリを開いてください。');\n }\n});\n// Do not embed or run a roulette in this HTML. Browsers may block this\n// automatic new-tab attempt; only then is a user-gesture button required.\nlaunch(true);\n})();\n</script></body></html>\n";
 const packedJson=await waitForExport(packed.text(),signal);
 const text=template.replace('%%MMR_CONFIG_JSON%%',()=>escaped(JSON.stringify(config)))
  .replace('%%MMR_PAYLOAD_JSON%%',()=>escaped(packedJson));
 const localized=window.MemorySharedI18n?.embed(text)||text;
 const blob=new Blob([localized],{type:'text/html;charset=utf-8'});
 if(blob.size>MAX_BYTES)throw new Error('HTMLが48MBを超えています。共有枚数を減らしてください。');
 return blob;
}
const zipCrcTable=Uint32Array.from({length:256},(_,index)=>{
 let value=index;
 for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0xedb88320:0);
 return value;
});
// ZIP "store" method: no third-party scripts and works with stock Android extractors.
// Only one trusted ASCII basename; no directories, paths, or executable files.
async function zipSingleHtmlFile(htmlBlob,signal){
  const buffer=await waitForExport(htmlBlob.arrayBuffer(),signal);
  const bytes=new Uint8Array(buffer);
  const name=new TextEncoder().encode('open-memory-roulette.html');
  const length=bytes.byteLength;
  if(length>MAX_BYTES-256||length>0xffffffff)throw new Error('ZIPファイルが48MBを超えます。コマ数を減らしてください。');
  let crc=0xffffffff;
  for(let start=0;start<length;start+=1048576){
   const end=Math.min(length,start+1048576);
   for(let i=start;i<end;i++)crc=(crc>>>8)^zipCrcTable[(crc^bytes[i])&255];
   if(end<length)await new Promise(resolve=>setTimeout(resolve,0));
   checkExport(signal);
  }
  crc=(crc^0xffffffff)>>>0;
  const local=new Uint8Array(30),l=new DataView(local.buffer);
  l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);
  l.setUint16(6,0x800,true);l.setUint16(8,0,true);
  l.setUint16(10,0,true);l.setUint16(12,0x21,true);
  l.setUint32(14,crc,true);l.setUint32(18,length,true);
  l.setUint32(22,length,true);l.setUint16(26,name.length,true);
  const central=new Uint8Array(46),c=new DataView(central.buffer);
  c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);
  c.setUint16(6,20,true);c.setUint16(8,0x800,true);
  c.setUint16(10,0,true);c.setUint16(12,0,true);
  c.setUint16(14,0x21,true);c.setUint32(16,crc,true);
  c.setUint32(20,length,true);c.setUint32(24,length,true);
  c.setUint16(28,name.length,true);
  const directoryOffset=local.length+name.length+length;
  const directoryLength=central.length+name.length;
  const end=new Uint8Array(22),e=new DataView(end.buffer);
  e.setUint32(0,0x06054b50,true);e.setUint16(8,1,true);
  e.setUint16(10,1,true);e.setUint32(12,directoryLength,true);
  e.setUint32(16,directoryOffset,true);
  return new Blob([local,name,bytes,central,name,end],{type:'application/zip'});
}
// Prebuild files before the tap: navigator.share needs a live user gesture.
async function prepareSimpleExports(){
 clearSimpleExports();
 const token=simpleExportToken;
 const direct=byId('shareDirectHtml'),save=byId('shareSaveZip'),notice=byId('shareSimpleStatus');
 direct.disabled=true;save.disabled=true;
 notice.textContent='共有ファイルを準備しています…';
 if(window.__memoryAdvancedShareEnabled||favoritePhoto)return;
 const controller=new AbortController();
 simpleExportAbort=controller;
 try{
  const c=snapshot();
  const html=await makeHtmlBundle(c,c.frames,controller.signal);
  if(token!==simpleExportToken)return;
  const stamp=Date.now();
  const htmlFile=new File([html],'memory-roulette-'+stamp+'.html',{type:'text/html'});
  const zip=await zipSingleHtmlFile(html,controller.signal);
  if(token!==simpleExportToken)return;
  simpleHtml=htmlFile;
  simpleZip=new File([zip],'memory-roulette-'+stamp+'.zip',{type:'application/zip'});
  direct.disabled=!(navigator.share&&navigator.canShare?.({files:[htmlFile]}));
  save.disabled=false;
  notice.textContent=direct.disabled
    ?'このブラウザーはHTMLの直接共有に対応していません。ZIPは保存できます。'
    :'準備完了。HTMLは直接共有、LINEにはZIPを保存して添付してください。';
 }catch(err){
  if(token!==simpleExportToken)return;
  notice.textContent='共有ファイルを作成できませんでした：'+String(err?.message||err);
 }finally{if(simpleExportAbort===controller)simpleExportAbort=null;}
}
byId('shareDirectHtml').addEventListener('click',async()=>{
 if(!simpleHtml)return;
 const file=simpleHtml;
 if(!navigator.share||!navigator.canShare?.({files:[file]})){
  byId('shareSimpleStatus').textContent='この環境ではHTMLファイルを直接共有できません。';
  return;
 }
 try{
  // Synchronous share() invocation from the tap; no async preparation here.
  await navigator.share({files:[file]});
  byId('shareSimpleStatus').textContent='共有先でHTMLファイルの送信を確認してください。';
 }catch(err){
  if(err?.name==='AbortError')return;
  window.MemoryI18n.setMessage(byId('shareSimpleStatus'),'直接共有に失敗しました（{0}）：{1}',
    String(err?.name||'Error'),() => window.MemoryI18n.errorDetail(err?.message||'共有先で拒否された可能性があります。'));
 }
});
byId('shareSaveZip').addEventListener('click',async()=>{
 if(!simpleZip)return;
 try{
  const result=await window.__memorySaveMediaFile(simpleZip,simpleZip.name);
  if(result?.mode==='cancelled')return;
  byId('shareSimpleStatus').textContent='ZIPを保存しました。LINEのトークから「＋」→「ファイル」で添付してください。';
 }catch(err){byId('shareSimpleStatus').textContent='ZIP保存失敗：'+String(err?.message||err);}
});
window.addEventListener('memory-share-settings-changed',()=>{
 if(document.body.dataset.appView==='share')window.__memoryShareOnOpen?.();
});
function checkExport(signal){
 if(signal.aborted)throw new DOMException('Export cancelled','AbortError');
}
function waitForExport(work,signal){
 return new Promise((resolve,reject)=>{
  const abort=()=>reject(new DOMException('Export cancelled','AbortError'));
  signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted)abort();
  Promise.resolve(work).then(value=>{
   signal.removeEventListener('abort',abort);resolve(value);
  },error=>{
   signal.removeEventListener('abort',abort);reject(error);
  });
 });
}
function updateStampControls(disabled){
 const singleFrame=(editorSource?.frames.length||0)<2;
 for(const id of ['shareMaskPrev','shareMaskNext'])byId(id).disabled=disabled||singleFrame;
 for(const id of ['shareMaskUndo','shareMaskCopy','shareMaskSize','shareMaskType'])byId(id).disabled=disabled;
}
async function runBusy(button,work){
 if(activeExport)return;
 clearOutput();
 outputOpener=button;
 const controller=new AbortController();
 activeExport=controller;button.disabled=true;updateStampControls(true);
 try{await work(controller.signal);}
 catch(err){if(!controller.signal.aborted){console.error('share studio:',err);message(err?.message||'処理できませんでした。');editorMessage(err?.message||'処理できませんでした。');}}
 finally{
  activeExport=null;
  button.disabled=false;
  byId('shareRouletteBuild').disabled=!getCreation()?.frames?.length;
  updateStampControls(false);
 }
}
function loadImage(src){
 return new Promise((resolve,reject)=>{
  const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('画像を読めませんでした。'));im.src=src;
 });
}
function drawPhoto(ctx,img,w,h){
 const iw=img.naturalWidth||img.width,ih=img.naturalHeight||img.height;
 const scale=Math.max(w/iw,h/ih), sw=iw*scale,sh=ih*scale;
 ctx.drawImage(img,(w-sw)/2,(h-sh)/2,sw,sh);
}
function coverMasks(ctx,items,w,h){
 for(const mark of (items||[])){
   const x=mark.x*w,y=mark.y*h,r=mark.size*Math.min(w,h)/2;
   ctx.save();
   ctx.fillStyle=stickerColors[mark.char]||'#e8b886';
   ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
   ctx.textAlign='center';ctx.textBaseline='middle';
   ctx.font=Math.round(r*1.28)+'px sans-serif';
   ctx.fillText(mark.char,x,y+1);
   ctx.restore();
 }
}
async function renderMasked(job,index,signal){
 checkExport(signal);
 const image=await waitForExport(loadImage(job.frames[index]),signal);
 const max=1080,scale=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));
 const w=Math.round(image.naturalWidth*scale),h=Math.round(image.naturalHeight*scale);
 const off=document.createElement('canvas');off.width=w;off.height=h;
 try{
  const context=off.getContext('2d',{alpha:false});
  context.drawImage(image,0,0,w,h);
  coverMasks(context,job.marks[index],w,h);
  return await waitForExport(new Promise((resolve,reject)=>off.toBlob(b=>b?resolve(b):reject(new Error('加工画像を生成できません')), 'image/jpeg',.88)),signal);
 }finally{off.width=off.height=0;}
}
async function maskedFrames(job,signal){
 const results=[];
 for(let i=0;i<job.frames.length;i++){
   checkExport(signal);
   editorMessage('画像を加工中 '+(i+1)+'/'+job.frames.length);
   const blob=await renderMasked(job,i,signal);
   results.push(await waitForExport(new Promise((resolve,reject)=>{
     const reader=new FileReader();
     reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);
     reader.readAsDataURL(blob);
   }),signal));
 }
 return results;
}
function movieMime(){
 if(typeof MediaRecorder==='undefined')return null;
 for(const item of [
  {mime:'video/mp4;codecs=avc1.42E01E',type:'video/mp4',ext:'.mp4'},
  {mime:'video/mp4',type:'video/mp4',ext:'.mp4'},
  {mime:'video/webm;codecs=vp9',type:'video/webm',ext:'.webm'},
  {mime:'video/webm;codecs=vp8',type:'video/webm',ext:'.webm'},
  {mime:'video/webm',type:'video/webm',ext:'.webm'}
 ]){
  if(MediaRecorder.isTypeSupported?.(item.mime))return item;
 }
 return null;
}
function chooseMovieSequence(c){
 // Prefer actually captured roulette frames; use a generated spin for a
 // saved roulette that was not just stopped on this page.
 if(recorded?.source===c&&Array.isArray(recorded.indices)&&recorded.indices.length&&recorded.stopIndex===shareStopIndex(c))
  return {...recorded,fortune:shareStopFortune(c,recorded.stopIndex)||recorded.fortune};
 const count=c.frames.length;
 let previous=-1;
 const indices=[];
 for(let i=0,n=Math.max(26,Math.min(64,count*4));i<n;i++){
   let ix=Math.floor(Math.random()*count);
   if(count>1&&ix===previous)ix=(ix+1+Math.floor(Math.random()*(count-1)))%count;
   indices.push(ix);previous=ix;
 }
 const stopIndex=shareStopIndex(c);
 return {source:c,indices,stopIndex,mode:c.mode,
   fortune:c.mode==='omikuji'?(shareStopFortune(c,stopIndex)||'今日の運勢'):null,generated:true};
}
async function makeNormalMovie(creation,frameImages,signal,playback=chooseMovieSequence(creation)){
 if(creation.frames.length<2)throw new Error('動画には2枚以上のコマが必要です。');
 if(!HTMLCanvasElement.prototype.captureStream)throw new Error('動画生成に対応していないブラウザです。');
 const format=movieMime();
 if(!format)throw new Error('このブラウザはMP4・WebMの録画に対応していません。');
 const photos=frameImages||playback.source.frames;
 const cache=new Map();
 let off,stream,rec,animation,stopTimer;
 try{
  const finalPhoto=await waitForExport(loadImage(photos[playback.stopIndex]),signal);
  const isLandscape=finalPhoto.naturalWidth>finalPhoto.naturalHeight*1.12;
  const w=isLandscape?960:540, h=isLandscape?540:960;
  // Convert sources to small temporary canvases one at a time instead of
  // retaining dozens of full-resolution decoded photos in memory.
  const indices=playback.indices.slice(-64);
  const used=[...new Set(indices.concat(playback.stopIndex))];
  for(const ix of used){
   checkExport(signal);
   const photo=ix===playback.stopIndex?finalPhoto:await waitForExport(loadImage(photos[ix]),signal);
   const thumb=document.createElement('canvas');
   cache.set(ix,thumb);
   thumb.width=Math.round(w*.6);thumb.height=Math.round(h*.6);
   drawPhoto(thumb.getContext('2d',{alpha:false}),photo,thumb.width,thumb.height);
  }
  checkExport(signal);
  off=document.createElement('canvas');off.width=w;off.height=h;
  const ctx=off.getContext('2d',{alpha:false});
  stream=off.captureStream(30);
  const chunks=[];
  rec=new MediaRecorder(stream,{mimeType:format.mime,videoBitsPerSecond:3000000});
  rec.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
  const done=new Promise(resolve=>{rec.onstop=()=>resolve(new Blob(chunks,{type:format.type}));});
  const failed=new Promise((_,reject)=>{
   rec.onerror=e=>reject(e.error||new Error('録画中にエラーが発生しました。'));
  });
  failed.catch(()=>{});
  const spinSeconds=Math.max(1.2,Math.min(5.4,indices.length*.075));
  const total=spinSeconds+1.8;
  // Canvas text is baked into the shared video, so translate it explicitly.
  const exportLanguage=window.MemoryI18n?.language||'ja';
  const localize=value=>window.MemoryI18n?.t?.(value,exportLanguage)||value;
  const paint=(index,stopped)=>{
   const img=cache.get(index)||cache.get(playback.stopIndex);
   ctx.fillStyle='#17141d';ctx.fillRect(0,0,w,h);
   drawPhoto(ctx,img,w,h);
   ctx.fillStyle='rgba(26,18,29,.78)';
   ctx.fillRect(0,0,w,76);
   ctx.font='bold '+(w>h?25:29)+'px sans-serif';ctx.textAlign='center';ctx.fillStyle='#fff7e5';
   ctx.fillText(localize('思い出ルーレットおみくじ'),w/2,48,w-24);
   ctx.fillStyle=stopped?'rgba(255,245,222,.95)':'rgba(0,0,0,.65)';
   ctx.fillRect(0,h-170,w,170);
   ctx.fillStyle=stopped?'#8d324c':'#fff';ctx.font='bold '+(w>h?39:49)+'px sans-serif';
   ctx.fillText(localize(stopped?(playback.mode==='omikuji'?(playback.fortune||'結果発表'):'この瞬間！'):'ルーレット抽選中…'),w/2,h-87,w-24);
   ctx.fillStyle='#494047';ctx.font='19px sans-serif';
   if(stopped)ctx.fillText(localize('自分では選ばなかった一枚に出会う'),w/2,h-42,w-24);
  };
  paint(indices[0]??playback.stopIndex,false);
  rec.start(250);
  const begun=performance.now();
  const rendered=new Promise((resolve,reject)=>{
   const tick=now=>{
    try{
     const t=(now-begun)/1000;
     if(t>=total){paint(playback.stopIndex,true);resolve();return;}
     const ix=t<spinSeconds?indices[Math.min(indices.length-1,Math.floor(t/spinSeconds*indices.length))]:playback.stopIndex;
     paint(ix,t>=spinSeconds);
     animation=requestAnimationFrame(tick);
    }catch(error){reject(error);}
   };
   animation=requestAnimationFrame(tick);
  });
  await waitForExport(Promise.race([rendered,failed]),signal);
  rec.stop();
  const timeout=new Promise((_,reject)=>{
   stopTimer=setTimeout(()=>reject(new Error('録画の終了を確認できませんでした。')),3000);
  });
  const blob=await waitForExport(Promise.race([done,failed,timeout]),signal);
  if(!blob.size)throw new Error('動画データが空です。');
  // Android fragmented MP4 headers can report 0s / ~3s even if frames last
  // longer. Patch mvhd/tkhd/mdhd using the actual sample timeline; do not
  // transcode or reorder the recorded frames.
  let movie=blob;
  if(format.type==='video/mp4'){
   if(typeof window.__memoryFixMp4Duration!=='function')
    throw new Error('動画の再生時間を確定できませんでした。ページを再読み込みしてください');
   movie=(await waitForExport(window.__memoryFixMp4Duration(blob,total),signal)).blob;
  }
  return {blob:movie,ext:format.ext,type:format.type};
 }finally{
  cancelAnimationFrame(animation);
  clearTimeout(stopTimer);
  if(rec){
   rec.onstop=rec.onerror=rec.ondataavailable=null;
   if(rec.state!=='inactive')try{rec.stop();}catch(e){}
  }
  stream?.getTracks().forEach(t=>t.stop());
  if(off)off.width=off.height=0;
  for(const thumb of cache.values())thumb.width=thumb.height=0;
 }
}
window.__memoryShareOnStarted=c=>{
 recording={source:c,indices:[],started:performance.now()};
 recorded=null;clearOutput();
};
window.__memoryShareOnFrame=index=>{
 if(!recording)return;
 recording.indices.push(index);
 if(recording.indices.length>100)recording.indices.shift();
};
window.__memoryShareOnStopped=data=>{
 if(!recording)return;
 recorded={source:recording.source,indices:recording.indices.slice(),stopIndex:data.index,
  fortune:data.fortune,mode:data.mode};
 if(!recorded.indices.length)recorded.indices=[recorded.stopIndex];
 recording=null;
};

function stopLabel(c,index){
 const count=c.frames.length;
 const raw=Number(c.times?.[index]);
 const time=Number.isFinite(raw)&&raw>=0?' ・ 元動画 '+raw.toFixed(1)+'秒':'';
 return (index+1)+' / '+count+'コマ'+time;
}
function selectStop(index,draw=null){
 if(activeExport)return;
 const c=getCreation();
 if(!c?.frames?.length||!Number.isInteger(index)||index<0||index>=c.frames.length)return;
 selectedStopIndex=index;
 selectedDraw=draw;
 frameGridPage=Math.floor(index/FRAME_PAGE_SIZE);
 editor.hidden=true;editorSource=null;marks=[];clearOutput();
 renderStopPicker();
}
function renderFramePage(){
 const c=getCreation(), grid=byId('shareStopFrameGrid');
 grid.replaceChildren();
 if(!c?.frames?.length)return;
 const pages=Math.ceil(c.frames.length/FRAME_PAGE_SIZE);
 frameGridPage=Math.max(0,Math.min(pages-1,frameGridPage));
 byId('shareFramePageLabel').textContent=(frameGridPage+1)+' / '+pages+'ページ';
 byId('shareFramePagePrev').disabled=frameGridPage===0;
 byId('shareFramePageNext').disabled=frameGridPage===pages-1;
 const start=frameGridPage*FRAME_PAGE_SIZE,end=Math.min(c.frames.length,start+FRAME_PAGE_SIZE);
 for(let i=start;i<end;i++){
  const btn=document.createElement('button');
  btn.type='button';btn.className='shareFrameThumb';
  const selected=i===shareStopIndex(c);
  btn.classList.toggle('is-selected',selected);
  btn.setAttribute('aria-pressed',String(selected));
  btn.setAttribute('aria-label',(i+1)+'コマ目を停止位置にする');
  const img=document.createElement('img');
  img.src=c.frames[i];img.loading='lazy';img.alt='';
  const label=document.createElement('span');label.textContent=(i+1)+'コマ目';
  btn.append(img,label);
  btn.addEventListener('click',()=>selectStop(i));
  grid.appendChild(btn);
 }
}
function renderPastDraws(c){
 const section=byId('sharePastDrawSection'),grid=byId('sharePastDrawGallery');
 grid.replaceChildren();
 const draws=(Array.isArray(c.drawHistory)?c.drawHistory:[])
   .filter(entry=>Number.isInteger(entry?.index)&&entry.index>=0&&entry.index<c.frames.length)
   .slice(-40).reverse();
 section.hidden=!draws.length;
 for(const draw of draws){
  const b=document.createElement('button');b.type='button';b.className='shareDrawCard';
  const active=draw===selectedDraw;
  b.classList.toggle('is-selected',active);
  b.setAttribute('aria-pressed',String(active));
  const image=document.createElement('img');image.src=c.frames[draw.index];image.loading='lazy';image.alt='';
  const info=document.createElement('span');
  const title=document.createElement('strong');
  const fortune=draw.displayFortune||draw.fortune;
  title.textContent=(draw.index+1)+'コマ目'+(fortune?' ・ '+fortune:'');
  const subtitle=document.createElement('small');
  subtitle.textContent=draw.drawnAt?new Date(draw.drawnAt).toLocaleString(window.MemoryI18n?.language||'ja-JP'):'過去の停止結果';
  info.append(title,subtitle);b.append(image,info);
  b.addEventListener('click',()=>selectStop(draw.index,draw));
  grid.appendChild(b);
 }
}
function renderStopPicker(){
 const c=getCreation();
 const format=byId('shareRouletteFormat').value;
 stopPicker.hidden=!window.__memoryAdvancedShareEnabled||!c?.frames?.length||!!favoritePhoto||['play','zip','html'].includes(format);
 if(stopPicker.hidden)return;
 const index=shareStopIndex(c);
 byId('shareSelectedFrameImage').src=c.frames[index];
 byId('shareSelectedFrameLabel').textContent=stopLabel(c,index);
 const fortune=shareStopFortune(c,index);
 byId('shareSelectedFrameFortune').textContent=fortune?'停止結果：'+fortune:'このコマで停止します';
 byId('shareStopPrev').disabled=c.frames.length<2;
 byId('shareStopNext').disabled=c.frames.length<2;
 byId('shareStopNote').textContent=shareFromPlayer
  ?'現在遊んでいるルーレットです。初期選択はこの画面を開いたときのコマです。'
  :'履歴から選んだルーレットです。過去の結果と全コマから停止位置を選べます。';
 renderPastDraws(c);
 if(byId('shareAllFramesDetails').open)renderFramePage();
}
byId('shareStopPrev').addEventListener('click',()=>{
 const c=getCreation();if(c?.frames?.length)selectStop((shareStopIndex(c)-1+c.frames.length)%c.frames.length);
});
byId('shareStopNext').addEventListener('click',()=>{
 const c=getCreation();if(c?.frames?.length)selectStop((shareStopIndex(c)+1)%c.frames.length);
});
byId('shareFramePagePrev').addEventListener('click',()=>{frameGridPage--;renderFramePage();});
byId('shareFramePageNext').addEventListener('click',()=>{frameGridPage++;renderFramePage();});
byId('shareAllFramesDetails').addEventListener('toggle',()=>{
 if(byId('shareAllFramesDetails').open)renderFramePage();
 else byId('shareStopFrameGrid').replaceChildren();
});
function setPreviewMeta(){
 const c=getCreation(),count=c?.frames?.length||0;
 const state=byId('shareSourceState');
 if(count){
  window.MemoryI18n.setMessage(state,shareFromPlayer?'現在のルーレット：{0}（{1}コマ）':'選んだルーレット：{0}（{1}コマ）',
    () => window.MemoryI18n.creationTitle(c,''),count);
 }else window.MemoryI18n.setText(state,'共有するルーレットがありません。ホームの「共有する」から履歴を選択してください。');
 byId('shareRouletteBuild').disabled=count<1||!!activeExport;
 const format=byId('shareRouletteFormat').value;
 byId('shareRouletteBuild').textContent=format==='movie'?'動画を作成して保存・共有':
   format==='play'?'遊べるファイルを作成して保存・共有':format==='zip'?'ZIPを作成して保存・共有':format==='html'?'HTMLを作成して保存・共有':'写真を作成して保存・共有';
 renderStopPicker();
}
async function savedCardPreviews(x){
 const count=Number(x.frameCount)||x.frames?.length||x.deckCandidateIds?.length||0;
 if(!count)return [];
 const positions=[0,Math.floor((count-1)/2),count-1];
 const indices=[...new Set(positions)].filter(i=>i>=0&&i<count);
 if(Array.isArray(x.frames)&&x.frames.length)return indices.map(i=>x.frames[i]).filter(Boolean);
 if(Array.isArray(x.deckCandidateIds)&&x.deckCandidateIds.length){
  const records=await getDeckFrameRecords(indices.map(i=>x.deckCandidateIds[i]));
  return records.map(x=>x?.imageData).filter(Boolean);
 }
 const image=await creationPreview(x);
 return image?[image]:[];
}
async function showSavedHistory(){
 const token=shareSelectToken;
 let selectionPending=false;
 savedGallery.replaceChildren();
 pickerStatus.textContent='保存済みのルーレットを探しています…';
 try{
  try{await window.__memoryHistoryMigrationPromise;}catch(e){console.warn('share migration',e);}
  const all=(await dbAll()).filter(x=>x?.id);
  if(token!==shareSelectToken)return;
  if(!all.length){
   pickerStatus.textContent='共有できるルーレットがありません。ホームから動画を選び、ルーレットを作ってください。';
   return;
  }
  pickerStatus.textContent=all.length+'件のルーレット。写真を確認して選んでください。';
  for(const x of all){
   const count=Number(x.frameCount)||x.frames?.length||x.deckCandidateIds?.length||0;
   const card=document.createElement('button');card.type='button';card.className='shareSavedCard';
   const preview=document.createElement('span');preview.className='shareSavedPreviews';
   for(let i=0;i<3;i++){
    const image=document.createElement('img');image.alt='';image.loading='lazy';
    image.src='./icons/memory-roulette-omikuji.png?v=memorybrand3';
    preview.appendChild(image);
   }
   const caption=document.createElement('span');caption.className='shareSavedCaption';
   const title=document.createElement('strong');window.MemoryI18n.setCreationTitle(title,x,'ルーレット');
   const date=new Date(x.updatedAt||x.createdAt||Date.now()).toLocaleString(window.MemoryI18n?.language||'ja-JP');
   const meta=document.createElement('small');
   meta.textContent=(x.mode==='omikuji'?'おみくじ':'通常ルーレット')+' ・ '+date+' ・ '+count+'コマ';
   caption.append(title,meta);
   const hint=document.createElement('span');hint.className='shareSavedArrow';hint.textContent='選ぶ ›';
   card.append(preview,caption,hint);
   savedGallery.appendChild(card);
   card.addEventListener('click',async()=>{
    if(selectionPending||token!==shareSelectToken||!card.isConnected||document.body.dataset.appView!=='share-picker')return;
    selectionPending=true;
    card.disabled=true;pickerStatus.textContent='選んだルーレットを読み込んでいます…';
    try{
     const c=await dbGet(x.id);
     if(token!==shareSelectToken)return;
     if(!c?.frames?.length)throw new Error('元画像が見つかりません。');
     savedSelection=c;shareFromPlayer=false;
     selectedStopIndex=null;selectedDraw=null;frameGridPage=0;
     window.__memoryNavigate?.('share');
    }catch(err){
     if(token!==shareSelectToken)return;
     console.error('share history hydrate failed',err);
     pickerStatus.textContent='読み込めませんでした：'+(err?.message||err);
     card.disabled=false;
     selectionPending=false;
    }
   });
   // Keep the list interactive while each card loads its own preview.
   savedCardPreviews(x).then(sources=>{
    if(token!==shareSelectToken)return;
    const images=preview.querySelectorAll('img');
    sources.forEach((src,i)=>{if(images[i]&&src)images[i].src=src;});
   }).catch(err=>console.warn('share card preview unavailable',err));
  }
 }catch(err){
  if(token!==shareSelectToken)return;
  console.error('share history list failed',err);
  pickerStatus.textContent='履歴を読み込めませんでした。ホームの「履歴」も確認してください。';
 }
}
window.__memoryShareOnPickerOpen=()=>{
 ++shareSelectToken;
 shareFromPlayer=false;savedSelection=null;
 selectedStopIndex=null;selectedDraw=null;favoritePhoto=null;
 showSavedHistory();
};
window.__memoryShareOnPickerClose=()=>{++shareSelectToken;};
window.__memoryShareOnOpen=()=>{
 ++shareSelectToken;
 clearSimpleExports();
 editor.hidden=true;editorSource=null;marks=[];clearOutput();
 if(favoritePhoto){
  stopPicker.hidden=true;
  byId('shareRouletteOptions').hidden=true;
  byId('shareSimpleActions').hidden=true;
  byId('shareFavoriteOptions').hidden=false;
  byId('sharePageHeading').textContent='お気に入りの写真を共有する';
  byId('shareSourceState').textContent='お気に入りから選んだ写真を共有します。';
  byId('shareFavoriteMask').checked=false;
  message('スタンプなしで共有できます。必要なときだけ「ひみつスタンプ」を選んでください。');
  return;
 }
 if(shareFromPlayer)savedSelection=null;
 byId('shareRouletteOptions').hidden=false;
 byId('shareFavoriteOptions').hidden=true;
 byId('sharePageHeading').textContent=shareFromPlayer?'このルーレットを共有する':'選んだルーレットを共有する';
 byId('shareRouletteMask').checked=false;
 byId('shareFavoriteMask').checked=false;
 byId('shareAllFramesDetails').open=false;
 frameGridPage=Math.floor(shareStopIndex(getCreation()||{frames:[]})/FRAME_PAGE_SIZE);
 setPreviewMeta();
 byId('shareSimpleActions').hidden=!!window.__memoryAdvancedShareEnabled;
 if(!window.__memoryAdvancedShareEnabled)void prepareSimpleExports();
 message('写真データはこの端末内で共有ファイルにまとめます。');
};
byId('shareOpenFromPlay').addEventListener('click',()=>{
 shareFromPlayer=true;savedSelection=null;favoritePhoto=null;
 selectedStopIndex=window.__memoryShareGetCurrentIndex?.()??null;
 selectedDraw=null;frameGridPage=0;
 window.__memoryNavigate?.('share');
});
byId('shareRouletteFormat').addEventListener('change',()=>{
 clearOutput();editor.hidden=true;editorSource=null;marks=[];setPreviewMeta();
 if(['play','html','zip'].includes(byId('shareRouletteFormat').value))message('受け取った人がルーレットを回せます。ZIPの場合は受信側で解凍してHTMLを開いてください。');
});
byId('shareRouletteMask').addEventListener('change',()=>{
 clearOutput();editor.hidden=true;editorSource=null;marks=[];
});
async function makePhotoBlob(frame,signal){
 const image=await waitForExport(loadImage(frame),signal);
 const canvas=document.createElement('canvas');
 try{
  canvas.width=image.naturalWidth||image.width;
  canvas.height=image.naturalHeight||image.height;
  canvas.getContext('2d',{alpha:false}).drawImage(image,0,0,canvas.width,canvas.height);
  return await waitForExport(new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('写真を作成できませんでした。')),'image/jpeg',.9)),signal);
 }finally{canvas.width=canvas.height=0;}
}
async function buildRouletteFile(c,format,signal,maskedFramesList=null,playback=null){
 checkExport(signal);
 // For an unmasked share, ALWAYS use the original candidate images from c.frames.
 // Stamps are never applied to the deck or written back to storage.
 const frames=maskedFramesList||c.frames;
 if(format==='play'){
   ready(packRoulette(c,frames),'memory-roulette-'+Date.now()+'.mmrplay',maskedFramesList?'スタンプ付きの遊べるルーレット':'遊べるルーレット');
 }else if(format==='zip'){
   const html=await makeHtmlBundle(c,frames,signal);
   const archive=await zipSingleHtmlFile(html,signal);
   ready(archive,'memory-roulette-'+Date.now()+'.zip',maskedFramesList?'スタンプ付きLINE用ZIP':'LINE用ZIPルーレット');
   // ready() displays the file-only direct sharing instructions. The ZIP still needs extraction by recipients.
 }else if(format==='html'){
   ready(await makeHtmlBundle(c,frames,signal),'memory-roulette-'+Date.now()+'.html',maskedFramesList?'スタンプ付きHTMLルーレット（実験）':'HTMLルーレット（実験）');
   // HTML uses the same file-only share mechanism; some targets may reject HTML attachments.
 }else if(format==='movie'){
   message('抽選動画を作成しています。画面を閉じずにお待ちください。');
   const {blob,ext,type}=await makeNormalMovie(c,maskedFramesList,signal,playback||chooseMovieSequence(c));
   ready(blob,'memory-roulette-'+Date.now()+ext,
    (maskedFramesList?'スタンプ付きの':'')+'抽選動画（'+(type==='video/mp4'?'MP4':'WebM')+'）');
 }else if(format==='photo'){
   const blob=await makePhotoBlob(frames[shareStopIndex(c)],signal);
   ready(blob,'memory-moment-'+Date.now()+'.jpg',maskedFramesList?'スタンプ付きの写真':'停止写真');
 }else throw new Error('共有形式を選んでください。');
}
byId('shareRouletteBuild').addEventListener('click',e=>runBusy(e.currentTarget,async signal=>{
 const c=snapshot(),format=byId('shareRouletteFormat').value;
 if((format==='play'||format==='zip'||format==='html'||format==='movie')&&c.frames.length<2)throw new Error('2コマ以上のルーレットが必要です。');
 if(byId('shareRouletteMask').checked){
   // Opening a new privacy session resets every previous mask, even if the
   // user exported a different masked format before.
   openEditor({...sourceForCurrent(),selectedFormat:format});
   return;
 }
 editor.hidden=true;editorSource=null;marks=[];
 await buildRouletteFile(c,format,signal);
}));
function validatePlayFile(payload){
 if(!payload||payload.format!=='memory-moments-playable'||payload.version!==1)throw new Error('対応していないルーレットファイルです。');
 const raw=payload.frames;
 if(!Array.isArray(raw)||raw.length<2||raw.length>LIMIT)throw new Error('画像枚数が不正です。');
 let sum=0;
 for(const src of raw){
   if(typeof src!=='string'||!/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(src))throw new Error('画像に不正なデータがあります。');
   sum+=src.length;
   if(src.length>7*1024*1024||sum>MAX_BYTES)throw new Error('共有データが大きすぎます。');
 }
 return {
  id:null,shareImported:true,title:String(payload.title||'共有ルーレット').slice(0,100),
  frames:raw,frameCount:raw.length,mode:payload.mode==='roulette'?'roulette':'omikuji',
  fortunes:[],times:raw.map((_,i)=>Number.isFinite(payload.times?.[i])?Number(payload.times[i]):i)
 };
}
// Local HTML supplies photos in browser memory only; no network/photo storage.
// Two isolated transports: iframe (public access) or an explicitly user-opened
// top-level tab (Access sign-in; avoids the login screen's iframe prohibition).
(function setupHtmlPackageReceiver(){
 const params=new URLSearchParams(location.search);
 const session=params.get('mmr_session')||'';
 if(params.get('mmr_html')!=='1'||!/^mmr-html-[a-f0-9]{32}$/.test(session))return;
 const isOpener=params.get('mmr_transport')==='opener';
 const sender=isOpener?window.opener:window.parent;
 if(!sender||sender===window)return;
 let handled=false;
 window.addEventListener('message',event=>{
  if(handled||event.source!==sender)return;
  if(event.origin!=='null'&&event.origin!==location.origin)return;
  const data=event.data;
  if(!data||data.kind!=='MMR_HTML_IMPORT'||data.session!==session)return;
  handled=true;
  const destination=event.origin==='null'?'*':event.origin;
  (async()=>{
   try{
    const creation=validatePlayFile(data.playable);
    if(typeof window.__memoryReceiveImportCreation!=='function')throw Error('受信機能が利用できません');
    // iframe storage may be partitioned. Only the top-level tab persists.
    const result=await window.__memoryReceiveImportCreation(creation,{persist:isOpener});
    sender.postMessage({kind:'MMR_HTML_IMPORTED',session,frameCount:creation.frames.length,saved:!!result.saved,duplicate:!!result.duplicate},destination);
   }catch(err){
    sender.postMessage({kind:'MMR_HTML_ERROR',session,reason:String(err?.message||'無効な画像')},destination);
   }
  })();
 });
 document.addEventListener('DOMContentLoaded',()=>{
  sender.postMessage({kind:'MMR_HTML_READY',session},'*');
 },{once:true});
})();
async function importReceivedFile(file,target){
 const show=text=>{if(target)target.textContent=text||'';};
 if(file.size>MAX_BYTES){show('48MB以下のルーレットファイルを選んでください。');return;}
 show('受信したルーレットを保存しています…');
 try{
  let data;
  if(/\.html?$/i.test(file.name)){
   // Extract only the known JSON payload. Do not parse untrusted markup
   // into a DOM: even an inert HTML document can load external subresources.
   const source=await file.text();
   const match=source.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/i);
   if(!match)throw Error('対応するルーレットHTMLではありません。');
   data=JSON.parse(match[1]);
  }else data=JSON.parse(await file.text());
  const c=validatePlayFile(data);
  if(typeof window.__memoryReceiveImportCreation!=='function')throw Error('受信機能が利用できません。');
  clearOutput();
  await window.__memoryReceiveImportCreation(c,{persist:true});
  show('');
 }catch(err){
  console.error('roulette import:',err);
  show('読み込めませんでした：'+String(err?.message||err));
 }
}
for(const id of ['shareImportFile','receivedImportFile']){
 byId(id)?.addEventListener('change',async e=>{
  const file=e.target.files?.[0];e.target.value='';
  if(file)await importReceivedFile(file,byId(id==='shareImportFile'?'receiveStatus':'receivedImportStatus'));
 });
}
function sourceForCurrent(){
 const c=snapshot();
 if(c.frames.length>LIMIT)throw new Error('スタンプ加工は120コマまでです。動画を少なく選択してください。');
 return {kind:'roulette',title:c.title||'ルーレット',frames:c.frames.slice(),creation:c,stopIndex:shareStopIndex(c)};
}
function sourceForGif(){
 const result=window.__memoryShareGetGifSource?.();
 if(!result?.frames||result.frames.length<2)throw new Error('先にGIF画面で2コマ以上の動画を選択してください。');
 if(result.frames.length>LIMIT)throw new Error('GIFのコマ数が120枚を超えます。');
 return {kind:'gif',title:result.title,frames:result.frames.map(f=>f.image),
  times:result.frames.map(f=>f.time),delay:result.delay};
}
window.__memoryShareOpenPhoto=item=>{
 if(!item?.image)return;
 favoritePhoto={image:item.image};
 savedSelection=null;shareFromPlayer=false;selectedStopIndex=null;selectedDraw=null;
 window.__memoryNavigate?.('share');
};
byId('shareFavoriteMask').addEventListener('change',()=>{
 clearOutput();editor.hidden=true;editorSource=null;marks=[];
});
byId('shareFavoriteBuild').addEventListener('click',e=>runBusy(e.currentTarget,async signal=>{
 if(!favoritePhoto?.image)throw new Error('お気に入り写真を選び直してください。');
 if(byId('shareFavoriteMask').checked){
  openEditor({kind:'photo',title:'お気に入り',frames:[favoritePhoto.image],selectedFormat:'photo'});
  return;
 }
 const blob=await makePhotoBlob(favoritePhoto.image,signal);
 ready(blob,'memory-moment-'+Date.now()+'.jpg','お気に入りの写真');
}));
// The GIF editor stays within the GIF workflow and reuses the same stamp controls.
const gifEditorHost=byId('labGifEditor');
const originalEditorAnchor=editor.nextSibling,originalOutputAnchor=output.nextSibling;
function closeGifPrivacy(){
 if(!gifEditorHost||editor.parentNode!==gifEditorHost)return;
 editor.hidden=true;editorSource=null;marks=[];clearOutput();
 panel.insertBefore(editor,originalEditorAnchor);
 panel.insertBefore(output,originalOutputAnchor);
}
window.__memoryShareGifClose=closeGifPrivacy;
byId('sharePrivacyGif').addEventListener('click',()=>{
 try{
  if(activeExport)return;
  const src=sourceForGif();
  closeGifPrivacy();
  if(!gifEditorHost)throw new Error('GIF編集画面を開けませんでした。ページを再読み込みしてください。');
  clearOutput();
  gifEditorHost.append(editor,output);
  openEditor({...src,selectedFormat:'gif'});
 }catch(err){
  const gifStatus=byId('labGifStatus');
  if(gifStatus){gifStatus.style.display='block';gifStatus.textContent=err?.message||String(err);}
 }
});
function openEditor(src){
 editorSource=src;marks=src.frames.map(()=>[]);editIndex=src.kind==='roulette'?Math.max(0,Math.min(src.frames.length-1,src.stopIndex||0)):0;chosen='🐻';maskSize=.27;
 byId('shareMaskType').value=chosen;
 byId('shareMaskSize').value=String(Math.round(maskSize*100));
 editor.hidden=false;
 window.MemoryI18n.setMessage(byId('sharePrivacyTitle'),'ひみつスタンプ：{0}',
   () => src.creation ? window.MemoryI18n.creationTitle(src.creation,'ルーレット') : src.title);
 updateStampControls(!!activeExport);
 const format=src.selectedFormat||'photo';
 const label=format==='movie'?'動画':format==='play'?'遊べるルーレット':format==='zip'?'ZIPルーレット':format==='html'?'HTMLルーレット':format==='gif'?'GIF':'写真';
 window.MemoryI18n.setMessage(byId('sharePrivacyExportSelected'),'スタンプ付き{0}を作成して保存・共有',
   () => window.MemoryI18n.t(label));
 editorMessage('スタンプで顔を隠せます。顔以外の背景や服装も確認してください。');
 renderEditor().catch(console.error);
 editor.scrollIntoView({behavior:'smooth',block:'start'});
}
async function renderEditor(){
 const source=editorSource,index=editIndex,token=++editorRenderToken;
 if(!source||!source.frames[index])return;
 let im;
 try{im=await loadImage(source.frames[index]);}
 catch(error){if(source===editorSource&&token===editorRenderToken)editorMessage(error.message);return;}
 if(source!==editorSource||token!==editorRenderToken)return;
 const max=600,ratio=Math.min(1,max/Math.max(im.naturalWidth,im.naturalHeight));
 canvas.width=Math.max(1,Math.round(im.naturalWidth*ratio));
 canvas.height=Math.max(1,Math.round(im.naturalHeight*ratio));
 pctx.drawImage(im,0,0,canvas.width,canvas.height);
 coverMasks(pctx,marks[index],canvas.width,canvas.height);
 byId('shareMaskIndex').textContent=(index+1)+' / '+source.frames.length+'コマ';
 byId('shareMaskCount').textContent=marks[index].length+'個のスタンプ';
}
canvas.addEventListener('click',e=>{
 if(activeExport||!editorSource)return;
 const box=canvas.getBoundingClientRect();
 if(!box.width||!box.height||!marks[editIndex])return;
 const x=Math.max(0,Math.min(1,(e.clientX-box.left)/box.width));
 const y=Math.max(0,Math.min(1,(e.clientY-box.top)/box.height));
 if(!Number.isFinite(x)||!Number.isFinite(y))return;
 clearOutput();
 marks[editIndex].push({x,y,size:maskSize,char:chosen});
 renderEditor().catch(console.error);
});
byId('shareMaskPrev').addEventListener('click',()=>{if(activeExport||marks.length<2)return;clearOutput();editIndex=(editIndex-1+marks.length)%marks.length;renderEditor().catch(console.error);});
byId('shareMaskNext').addEventListener('click',()=>{if(activeExport||marks.length<2)return;clearOutput();editIndex=(editIndex+1)%marks.length;renderEditor().catch(console.error);});
byId('shareMaskUndo').addEventListener('click',()=>{if(activeExport)return;clearOutput();marks[editIndex]?.pop();renderEditor().catch(console.error);});
byId('shareMaskCopy').addEventListener('click',()=>{
 if(activeExport||!marks[editIndex]?.length)return;
 if(!confirm('このスタンプ位置をすべてのコマにコピーします。人物が動くと顔が露出することがあります。全コマを必ず確認してください。'))return;
 clearOutput();
 marks=marks.map(()=>marks[editIndex].map(m=>({...m})));
 renderEditor().catch(console.error);
});
byId('shareMaskSize').addEventListener('input',e=>{if(activeExport)return;const size=Number(e.target.value)/100;if(Number.isFinite(size)&&size>0&&size<=1)maskSize=size;});
byId('shareMaskType').addEventListener('change',e=>{if(!activeExport)chosen=e.target.value;});
byId('sharePrivacyClose').addEventListener('click',()=>{
 clearOutput();
 if(editorSource?.kind==='gif')closeGifPrivacy();
 else{editor.hidden=true;editorSource=null;}
});
function exportChecked(){
 if(!editorSource)throw new Error('編集する画像を選んでください。');
 if(!marks.some(arr=>arr.length))throw new Error('まずスタンプを置いてください。');
 if(editorSource.kind==='roulette'&&editorSource.selectedFormat==='photo'&&!(marks[editorSource.stopIndex]?.length))
  throw new Error('共有する停止コマにスタンプを置いてください。');
 const untouched=marks.filter(arr=>!arr.length).length;
 if(editorSource.frames.length>1&&untouched){
   editorMessage('スタンプ未設定のコマが'+untouched+'枚あります。隠したい部分がないか確認してください。');
 }
}
byId('sharePrivacyExportSelected').addEventListener('click',e=>runBusy(e.currentTarget,async signal=>{
 exportChecked();
 const job={...editorSource,frames:editorSource.frames.slice(),times:editorSource.times?.slice(),
   marks:marks.map(frame=>frame.map(mark=>({...mark}))),editIndex};
 const format=job.selectedFormat;
 const playback=format==='movie'?chooseMovieSequence(job.creation):null;
 if(format==='photo'){
   const index=job.kind==='roulette'?job.stopIndex:job.editIndex;
   const blob=await renderMasked(job,index,signal);
   ready(blob,'secret-moment-'+Date.now()+'.jpg','スタンプ付きの写真（選択した停止コマ）');
   return;
 }
 const frames=await maskedFrames(job,signal);
 if(format==='gif'){
   if(typeof window.__memoryShareEncodeGif!=='function')throw new Error('GIF書き出し機能が利用できません。');
   const items=frames.map((image,i)=>({image,time:Number.isFinite(job.times?.[i])?job.times[i]:i}));
   const blob=await window.__memoryShareEncodeGif(items,job.delay||20,()=>signal.aborted);
   ready(blob,'secret-roulette-'+Date.now()+'.gif','スタンプ付きGIF');
   return;
 }
 await buildRouletteFile(job.creation,format,signal,frames,playback);
}));
if(location.hash==='#share')window.__memoryShareOnOpen?.();
if(location.hash==='#share-picker')window.__memoryShareOnPickerOpen?.();
})();

