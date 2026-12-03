/* Save generated media to a user-selected location on supported browsers. */
(()=>{
'use strict';
const mediaTypes={
  '.mp4':{type:'video/mp4',folder:'videos',label:'MP4 動画'},
  '.webm':{type:'video/webm',folder:'videos',label:'WebM 動画'},
  '.gif':{type:'image/gif',folder:'pictures',label:'GIF 画像'},
  '.png':{type:'image/png',folder:'pictures',label:'PNG 画像'},
  '.jpg':{type:'image/jpeg',folder:'pictures',label:'JPEG 画像'},
  '.jpeg':{type:'image/jpeg',folder:'pictures',label:'JPEG 画像'},
  '.webp':{type:'image/webp',folder:'pictures',label:'WebP 画像'}
};
function extension(filename){
  return (String(filename||'').match(/\.[a-z0-9]+$/i)||[''])[0].toLowerCase();
}
function needsManualSave(){
  const agent=navigator.userAgent||'';
  return /iPad|iPhone|iPod|Line\//i.test(agent)||
    (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
}
let dismissLink=null;
let saveGeneration=0;
function dismissFallback(){
  ++saveGeneration;
  dismissLink?.();
}
function showSaveLink(blob,filename){
  dismissLink?.();
  const url=URL.createObjectURL(blob);
  const notice=document.createElement('aside');
  notice.className='mediaSaveFallback note';
  notice.setAttribute('role','status');
  const link=document.createElement('a'),close=document.createElement('button');
  const translate=text=>window.MemoryI18n?.t(text)||text;
  link.href=url;
  link.target='_blank';
  link.rel='noopener';
  link.download=filename;
  link.textContent=translate('ファイルを開いて保存');
  close.type='button';close.textContent=translate('閉じる');
  notice.append(link,close);
  dismissLink=()=>{
    URL.revokeObjectURL(url);
    notice.remove();
    dismissLink=null;
  };
  close.addEventListener('click',dismissLink,{once:true});
  document.body.appendChild(notice);
  link.focus();
}
window.addEventListener('pagehide',dismissFallback);
function download(blob,filename){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;
  a.download=filename;
  a.style.display='none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function prepare(filename){
  if(needsManualSave())return {mode:'interactive'};
  if(typeof window.showSaveFilePicker!=='function')return {mode:'download'};
  const ext=extension(filename);
  const media=mediaTypes[ext];
  const options={
    suggestedName:filename,
    id:media?.folder==='videos'?'memory-roulette-videos':media?.folder==='pictures'?'memory-roulette-pictures':'memory-roulette-files',
    startIn:media?.folder||'downloads'
  };
  if(media)options.types=[{description:window.MemoryI18n?.t(media.label)||media.label,accept:{[media.type]:[ext]}}];
  try{
    // Invoke from the save click after the output exists.
    const handle=await window.showSaveFilePicker(options);
    return {mode:'picker',handle};
  }catch(err){
    if(err?.name==='AbortError')return {mode:'cancelled'};
    console.warn('Save picker unavailable; falling back to downloads',err);
    return {mode:'download',warning:'保存先を選択できなかったため、通常のダウンロードを使用します。'};
  }
}
async function finish(blob,filename){
  if(!(blob instanceof Blob)||!blob.size)throw new Error('保存するデータがありません。');
  const generation=++saveGeneration;
  dismissLink?.();
  const target=await prepare(filename);
  if(generation!==saveGeneration||target.mode==='cancelled')return {mode:'cancelled'};
  if(target.mode==='interactive'){
    const file=new File([blob],filename,{type:blob.type||'application/octet-stream'});
    try{
      if(navigator.userActivation?.isActive!==false&&navigator.share&&navigator.canShare?.({files:[file]})){
        await navigator.share({files:[file]});
        if(generation!==saveGeneration)return {mode:'cancelled'};
        return {mode:'download',warning:'共有シートを開きました。'};
      }
    }catch(error){if(error?.name==='AbortError')return {mode:'cancelled'};}
    if(generation!==saveGeneration)return {mode:'cancelled'};
    showSaveLink(blob,filename);
    return {mode:'download',warning:'表示されたリンクからファイルを開いて保存してください。'};
  }
  if(target.mode==='picker'){
    let writer;
    try{
      writer=await target.handle.createWritable();
      await writer.write(blob);
      await writer.close();
      return {mode:'picker'};
    }catch(err){
      try{await writer?.abort();}catch(e){}
      if(generation!==saveGeneration)return {mode:'cancelled'};
      console.warn('Direct media save failed; falling back to downloads',err);
      download(blob,filename);
      return {mode:'download',warning:'選択したフォルダへの書き込みができず、通常のダウンロードに切り替えました。'};
    }
  }
  download(blob,filename);
  return {mode:'download',warning:target.warning||''};
}
window.__memorySaveMediaFile=(blob,filename)=>finish(blob,filename);
window.__memoryNeedsInteractiveMediaSave=()=>needsManualSave()||typeof window.showSaveFilePicker==='function';
window.__memoryDismissMediaSaveFallback=dismissFallback;
})();
