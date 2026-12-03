(()=>{
'use strict';
const VALID=new Set(['home','create','library','play','favorites','history','settings','gif','share','share-picker','receive','received']);
let currentView='home';
let returnFromPlay='home';
let returnFromShare='home';
let scrollToken=0;

function routeFromHash(){
  const raw=(location.hash||'').replace(/^#/,'');
  return VALID.has(raw)?raw:'home';
}
function forceTop(){
  const token=++scrollToken;
  const go=()=>{
    if(token!==scrollToken)return;
    window.scrollTo(0,0);
    document.documentElement.scrollTop=0;
    document.body.scrollTop=0;
  };
  go();
  requestAnimationFrame(()=>{go();requestAnimationFrame(go);});
  setTimeout(go,60);
}
function closeView(view){
  try{
    if(view==='play')window.__memoryExitRoulette?.();
    if(view==='gif')window.__memoryGifClose?.();
    if(view==='share')window.__memoryShareOnClose?.();
    if(view==='share-picker')window.__memoryShareOnPickerClose?.();
  }catch(err){console.error('view cleanup failed',err);}
}
function applyView(view){
  const target=VALID.has(view)?view:'home';
  // Android's edge-swipe Back changes history without clicking #backBtn.
  if(currentView!==target){
    closeView(currentView);
    window.__memoryDismissMediaSaveFallback?.();
  }
  if(currentView==='favorites'&&target!=='favorites'){
    Promise.resolve(window.__memoryCommitFavoriteDeletes?.()).catch(err=>console.error('favorite delete commit failed',err));
  }
  if(currentView!==target)window.__memoryDismissFavoriteOverlays?.();
  const enteringGif=target==='gif'&&currentView!=='gif';
  document.body.dataset.appView=target;
  document.querySelectorAll('[data-app-view]').forEach(el=>{
    const active=el.dataset.appView===target;
    el.hidden=false;
    el.classList.toggle('is-active-view',active);
    el.setAttribute('aria-hidden',active?'false':'true');
  });
  currentView=target;
  if(target==='library')window.__memoryDeckRender?.();
  if(enteringGif)Promise.resolve(window.__memoryGifOpen?.()).catch(err=>console.error('GIF page init failed',err));
  if(target==='received')Promise.resolve(window.__memoryReceivedOnOpen?.()).catch(err=>console.error('received view init failed',err));
  if(target==='share-picker')window.__memoryShareOnPickerOpen?.();
  if(target==='share')window.__memoryShareOnOpen?.();
  forceTop();
}
function writeRoute(target,replace=false){
  const hash='#'+target;
  if(location.hash===hash)return;
  try{
    const fn=replace?'replaceState':'pushState';
    window.history[fn]({view:target},'',hash);
  }catch(e){
    location.hash=hash;
  }
}
function navigate(view,options={}){
  const target=VALID.has(view)?view:'home';
  if(target==='play'&&currentView!=='play'){
    // Imported roulettes return to the dedicated receive view.
    if(!(currentView==='share'&&returnFromShare==='play')){
      returnFromPlay=currentView==='create'?'home':currentView;
    }
  }
  if(target==='share'&&currentView!=='share'){
    // The share button in the player should return to that exact player,
    // not always to the home page.
    returnFromShare=currentView==='play'?'play':currentView==='create'?'home':currentView;
  }
  // Paint the destination first. History updates must never be able to leave a blank page.
  applyView(target);
  writeRoute(target,!!options.replace);
}
window.__memoryNavigate=navigate;
window.__memoryBackFromPlay=()=>navigate(returnFromPlay||'home');
window.__memoryBackFromShare=()=>navigate(returnFromShare||'home');

document.addEventListener('click',e=>{
  const shareBack=e.target.closest?.('#shareBackBtn');
  if(shareBack){
    e.preventDefault();
    window.__memoryBackFromShare();
    return;
  }
  const newBtn=e.target.closest?.('#homeNewVideoBtn,#createPickBtn');
  if(newBtn){
    e.preventDefault();
    const input=document.getElementById('fileInput');
    if(input){
      // Clearing before opening allows choosing the same video again.
      // Never override the busy state of an active extraction or transfer.
      if(input.disabled||window.__memoryDeckIsBusy?.()){alert('別の動画分析またはバックアップ・復元が実行中です');return;}
      input.value='';
      input.click();
    }
    return;
  }
  const back=e.target.closest?.('[data-nav-back]');
  if(back){
    e.preventDefault();
    navigate('home');
    return;
  }
  const routeBtn=e.target.closest?.('[data-route]');
  if(routeBtn){
    e.preventDefault();
    const route=routeBtn.dataset.route;
    navigate(route);
    if(route==='library'){
      Promise.resolve(window.__memoryDeckStartSelection?.()).catch(err=>console.error('library selection init failed',err));
    }
  }
});

// Leaving the PWA/document may trigger pagehide instead of popstate.
window.addEventListener('pagehide',()=>closeView(currentView));
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  if(currentView==='gif')Promise.resolve(window.__memoryGifOpen?.()).catch(err=>console.error('GIF page init failed',err));
  if(currentView==='share')window.__memoryShareOnOpen?.();
  if(currentView==='share-picker')window.__memoryShareOnPickerOpen?.();
});
function applyHistoryRoute(){
  const view=routeFromHash();
  if(view!==currentView)applyView(view);
}
window.addEventListener('popstate',applyHistoryRoute);
window.addEventListener('hashchange',applyHistoryRoute);
applyView(routeFromHash());
})();
