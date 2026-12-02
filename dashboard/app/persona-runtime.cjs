'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
class PersonaRuntime{
 constructor(personas,account){this.personas=personas;this.account=account;this.scope=new AsyncLocalStorage();}
 id(){return this.scope.getStore()?.persona||'wendi';}
 selected(chat){return this.personas.forChat(this.account(),chat);}
 run(item,fn){const chat=item.chatId||item.senderId||'',account=this.account();return this.scope.run({persona:this.personas.forChat(account,chat),account,chat},fn);}
 config(){const scope=this.scope.getStore(),config=this.personas.runtimeConfig(this.id());return scope?{...config,chatLanguage:this.personas.languageFor(scope.account,scope.chat)}:config;}
 directory(){return this.personas.directory(this.id());}
 name(chat){return this.personas.config(this.selected(chat)).name;}
}
module.exports={PersonaRuntime};
