'use strict';
// UI-only preferences; no backend, account, or authorization state is changed.
window.wealSidebar=(()=>{
 const groups=[
  {id:'workspace',title:'navWorkspace',pages:window.backend?.mac?['connection','overview','bots']:['overview','connection','bots']},
  {id:'messages',title:'navMessages',pages:['messages','outbox','speech','management']},
  {id:'system',title:'navSystem',pages:['capabilities','diagnostics','appearance']}
 ];
 const key='weal.sidebar.closed-groups.v1',valid=new Set(groups.map(g=>g.id));
 let closed=new Set();
 try{const saved=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(saved))closed=new Set(saved.filter(id=>valid.has(id)));}catch{}
 const save=()=>{try{localStorage.setItem(key,JSON.stringify([...closed]));}catch{}};
 document.addEventListener('toggle',event=>{
  const node=event.target;
  if(!(node instanceof HTMLDetailsElement)||!node.matches('.side-nav .nav-group')||!node.isConnected)return;
  const id=node.dataset.navGroup;if(!valid.has(id))return;
  if(node.open)closed.delete(id);else closed.add(id);
  save();
 },true);
 function reveal(route){const group=groups.find(g=>g.pages.includes(route));if(group&&closed.delete(group.id))save();}
 return {
  reveal,
  html(navLink,t,allowed){return groups.map(group=>({...group,pages:group.pages.filter(page=>!allowed||allowed.includes(page))})).filter(group=>group.pages.length).map(group=>'<details class="nav-group" data-nav-group="'+group.id+'" '+(!closed.has(group.id)?'open':'')+'><summary><span>'+t(group.title)+'</span></summary><div class="nav-group-links">'+group.pages.map(navLink).join('')+'</div></details>').join('');},
  sync(route){
   document.querySelectorAll('.side-nav a[href]').forEach(link=>{if(link.getAttribute('href')==='#'+route)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');});
   document.querySelectorAll('.side-nav .nav-group').forEach(group=>{const open=!closed.has(group.dataset.navGroup);if(group.open!==open)group.open=open;});
  }
 };
})();
