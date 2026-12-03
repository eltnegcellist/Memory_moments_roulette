/* Repair fragmented MP4 duration headers before saving Android MediaRecorder movies.
 * Some gallery apps read the mvhd/tkhd header (often 0 or ~3s) instead of the
 * actual moof/trun sample timeline (~12s). Samples are never transcoded. */
(function(scope){
'use strict';
function u64(v,p){return v.getUint32(p)*4294967296+v.getUint32(p+4);}
function put64(v,p,n){v.setUint32(p,Math.floor(n/4294967296));v.setUint32(p+4,n>>>0);}
function boxes(v,from,to){
  const result=[];
  for(let p=from;p<to;){
    if(p+8>to)throw Error('MP4のボックスヘッダーが不正です');
    let size=v.getUint32(p),header=8;
    if(size===1){if(p+16>to)throw Error('MP4の拡張ボックスが不正です');size=u64(v,p+8);header=16;}
    else if(size===0)size=to-p;
    if(!Number.isSafeInteger(size)||size<header||p+size>to)throw Error('MP4のボックス長が不正です');
    const type=String.fromCharCode(...new Uint8Array(v.buffer,v.byteOffset+p+4,4));
    result.push({type,from:p,data:p+header,end:p+size});
    p+=size;
  }
  return result;
}
const find=(items,type)=>items.find(x=>x.type===type);
function requireBytes(box,position,length){
  if(position<box.data||!Number.isSafeInteger(length)||length<0||position>box.end-length)
    throw Error('MP4の'+box.type+'ボックスが途中で切れています');
}
function version(v,b){
  requireBytes(b,b.data,4);
  const value=v.getUint8(b.data);
  if(value>1)throw Error('MP4のボックスバージョンが不正です');
  return value;
}
function flags(v,b){
  requireBytes(b,b.data,4);
  return v.getUint32(b.data)&0xffffff;
}
function header(v,b,kind){
  const wide=version(v,b)===1;
  requireBytes(b,b.data,kind==='tkhd'?(wide?36:24):(wide?32:20));
  if(kind==='tkhd'){
    const id=v.getUint32(b.data+(wide?20:12));
    const pos=b.data+(wide?28:20); // v1 tkhd duration begins at +28 (not reserved fields at +32)
    return {id,pos,wide,duration:wide?u64(v,pos):v.getUint32(pos)};
  }
  const scale=v.getUint32(b.data+(wide?20:12)),pos=b.data+(wide?24:16);
  return {scale,pos,wide,duration:wide?u64(v,pos):v.getUint32(pos)};
}
function setDuration(v,h,value){
  const n=Math.max(0,Math.round(value));
  if(!Number.isSafeInteger(n)||(!h.wide&&n>0xffffffff))throw Error('MP4の再生時間が不正です');
  if(h.wide)put64(v,h.pos,n);else v.setUint32(h.pos,n);
}
function parseTracks(v,moovBoxes){
  const tracks=new Map();
  for(const b of moovBoxes){
    if(b.type!=='trak')continue;
    const children=boxes(v,b.data,b.end),tkhd=find(children,'tkhd'),mdia=find(children,'mdia');
    if(!tkhd||!mdia)continue;
    const mdhd=find(boxes(v,mdia.data,mdia.end),'mdhd');
    if(!mdhd)continue;
    const movie=header(v,tkhd,'tkhd'),media=header(v,mdhd,'mdhd');
    if(media.scale)tracks.set(movie.id,{movie,media,decodeEnd:0,start:Infinity,end:-Infinity});
  }
  return tracks;
}
function trexDefaults(v,mvex){
  const values=new Map();
  if(mvex)for(const b of boxes(v,mvex.data,mvex.end)){
    if(b.type!=='trex')continue;
    requireBytes(b,b.data,24);
    values.set(v.getUint32(b.data+4),v.getUint32(b.data+12));
  }
  return values;
}
function scanRun(v,run,decodeTime,defaultDuration,track){
  const signedOffset=version(v,run)===1;
  requireBytes(run,run.data,8);
  const rf=flags(v,run),count=v.getUint32(run.data+4);
  const hasDuration=!!(rf&0x100);
  const hasOffset=!!(rf&0x800);
  const durationField=hasDuration?4:0;
  const offsetField=durationField+(rf&0x200?4:0)+(rf&0x400?4:0);
  const stride=offsetField+(hasOffset?4:0);
  let position=run.data+8+(rf&1?4:0)+(rf&4?4:0);
  requireBytes(run,position,count*stride);
  if(!count)return decodeTime;
  // When omitted, every sample uses the default duration. Avoid walking a
  // table with zero or irrelevant per-sample fields.
  if(!hasDuration&&!hasOffset){
    const end=decodeTime+count*defaultDuration;
    if(!Number.isSafeInteger(end))throw Error('MP4の再生時間が不正です');
    track.start=Math.min(track.start,decodeTime);
    track.end=Math.max(track.end,end);
    return end;
  }
  for(let i=0;i<count;i++,position+=stride){
    const duration=hasDuration?v.getUint32(position):defaultDuration;
    const offset=hasOffset?(signedOffset?v.getInt32(position+offsetField):v.getUint32(position+offsetField)):0;
    const start=decodeTime+offset,end=start+duration;
    decodeTime+=duration;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||!Number.isSafeInteger(decodeTime))
      throw Error('MP4の再生時間が不正です');
    track.start=Math.min(track.start,start);
    track.end=Math.max(track.end,end);
  }
  return decodeTime;
}
function scanFragment(v,traf,tracks,defaults){
  const list=boxes(v,traf.data,traf.end);
  const tfhd=find(list,'tfhd'),tfdt=find(list,'tfdt');
  if(!tfhd)return;
  requireBytes(tfhd,tfhd.data,8);
  const id=v.getUint32(tfhd.data+4),track=tracks.get(id);
  if(!track)return;
  const f=flags(v,tfhd);
  const off=tfhd.data+8+(f&1?8:0)+(f&2?4:0);
  requireBytes(tfhd,off,(f&8?4:0)+(f&0x10?4:0)+(f&0x20?4:0));
  const defaultDuration=f&8?v.getUint32(off):defaults.get(id)||0;
  let decodeTime=track.decodeEnd;
  if(tfdt){
    const wide=version(v,tfdt)===1;
    requireBytes(tfdt,tfdt.data+4,wide?8:4);
    decodeTime=wide?u64(v,tfdt.data+4):v.getUint32(tfdt.data+4);
    if(!Number.isSafeInteger(decodeTime))throw Error('MP4の開始時間が不正です');
  }
  for(const run of list){
    if(run.type==='trun')decodeTime=scanRun(v,run,decodeTime,defaultDuration,track);
  }
  track.decodeEnd=decodeTime;
}
function patch(buffer,expectedSeconds,options={}){
  const view=new DataView(buffer),roots=boxes(view,0,buffer.byteLength);
  const moov=find(roots,'moov'),fragments=roots.filter(x=>x.type==='moof');
  if(!moov||!fragments.length)return {buffer,patched:false,reason:'not-fragmented'};
  const parts=boxes(view,moov.data,moov.end),mvhd=find(parts,'mvhd');
  if(!mvhd)throw Error('MP4の再生時間情報がありません');
  const movie=header(view,mvhd,'mvhd'),tracks=parseTracks(view,parts);
  if(!movie.scale||!tracks.size)throw Error('MP4の動画トラック情報が不正です');
  const mvex=find(parts,'mvex'),defaults=trexDefaults(view,mvex);
  for(const fragment of fragments){
    for(const child of boxes(view,fragment.data,fragment.end))
      if(child.type==='traf')scanFragment(view,child,tracks,defaults);
  }
  const presented=[...tracks.values()].filter(t=>t.start<t.end&&t.end>0);
  let firstPts=Infinity,lastPts=0;
  for(const t of presented){
    firstPts=Math.min(firstPts,t.start/t.media.scale);
    lastPts=Math.max(lastPts,t.end/t.media.scale);
  }
  const initialPts=Math.max(0,firstPts);
  const seconds=lastPts-initialPts;
  if(!Number.isFinite(seconds)||seconds<=0)throw Error('MP4の再生時間を取得できませんでした');
  if(Number.isFinite(expectedSeconds)&&Math.abs(seconds-expectedSeconds)>Math.max(1.5,expectedSeconds*.12))
    throw Error('録画した動画の再生時間が予定と一致しません。再度お試しください');
  const previousHeaderSeconds=movie.duration/movie.scale;
  setDuration(view,movie,seconds*movie.scale);
  for(const t of presented){
    const duration=t.end/t.media.scale-initialPts;
    t.seconds=duration;
    if(!options.preserveMediaDuration)setDuration(view,t.media,duration*t.media.scale);
    setDuration(view,t.movie,duration*movie.scale);
  }
  if(mvex)for(const b of boxes(view,mvex.data,mvex.end)){
    if(b.type!=='mehd')continue;
    const wide=version(view,b)===1;
    requireBytes(b,b.data+4,wide?8:4);
    setDuration(view,{pos:b.data+4,wide},seconds*movie.scale);
  }
  return {buffer,patched:true,seconds,previousHeaderSeconds,
    tracks:[...tracks.values()].map(t=>({seconds:t.seconds||0}))};
}
async function browserDuration(blob){
  if(typeof document==='undefined'||typeof URL.createObjectURL!=='function')return null;
  const url=URL.createObjectURL(blob),video=document.createElement('video');
  try{return await new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(null),2500);
    video.onloadedmetadata=()=>{clearTimeout(timer);resolve(Number.isFinite(video.duration)?video.duration:null);};
    video.onerror=()=>{clearTimeout(timer);resolve(null);};
    video.preload='metadata';video.src=url;
  });}finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
}
async function normalize(blob,expectedSeconds){
  if(!blob||!blob.size||!blob.type.startsWith('video/mp4'))return {blob,patched:false};
  const original=await blob.arrayBuffer();
  const result=patch(original.slice(0),expectedSeconds);
  if(!result.patched)return {blob,patched:false};
  let fixed=new Blob([result.buffer],{type:'video/mp4'});
  const actual=await browserDuration(fixed), tolerance=Math.max(.2,result.seconds*.02);
  if(actual!==null&&Math.abs(actual-result.seconds)>tolerance){
    const alternate=patch(original.slice(0),expectedSeconds,{preserveMediaDuration:true});
    const candidate=new Blob([alternate.buffer],{type:'video/mp4'});
    const candidateDuration=await browserDuration(candidate);
    if(candidateDuration!==null&&Math.abs(candidateDuration-result.seconds)<=tolerance)
      return {...alternate,blob:candidate,mediaDurationPreserved:true};
    throw Error('動画の再生時間を正しく確認できませんでした。再度お試しください');
  }
  return {...result,blob:fixed};
}
scope.__memoryFixMp4Duration=normalize;
scope.__memoryPatchMp4DurationBuffer=patch;
})(typeof window!=='undefined'?window:globalThis);
