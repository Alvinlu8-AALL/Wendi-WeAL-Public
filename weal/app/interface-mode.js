'use strict';
// This preference changes presentation only, never account or Bot permissions.
window.wealMode=(()=>{
 const key='weal.interface-mode.v1';
 const simplePages=['connection','overview','bots','appearance'];
 let mode=window.backend.mac?'simple':'professional';
 try{const saved=localStorage.getItem(key);if(['simple','professional'].includes(saved))mode=saved;}catch{}
 return {
  get:()=>mode,
  pages:all=>mode==='simple'?all.filter(page=>simplePages.includes(page)):all,
  set(value){
   if(!['simple','professional'].includes(value))return false;
   mode=value;try{localStorage.setItem(key,mode);}catch{}
   return true;
  }
 };
})();
