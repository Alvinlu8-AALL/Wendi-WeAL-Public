'use strict';
const {person,room}=require('./onebot-message.cjs');
// Account transport permission is distinct from Wendi's reply policy.
function permitsConversation(configuration,chat,self){
 return chat!==self && (person(chat)||room(chat)) &&
  (configuration?.accountWide===true || configuration?.conversations?.includes(chat)===true);
}
function accountRestorePermissions(saved,self){
 if(saved?.account_wide!==true || saved.self_id!==self || !person(self))return null;
 return saved.permissions || null;
}
const temporaryConnectionErrors=new Set(['bridgeNativeGroupAccessDenied','bridgeNativeGroupUnavailable',
 'bridgeNativeGroupEndpointUnavailable','bridgeNativeRecoveryUnavailable','bridgeNativeProcessUnverified',
 'bridgeNativeTryAgain','bridgeUnavailable','bridgeDisconnected','bridgeNativeEndpointUnavailable']);
function retainAccountLinkOnError(code){return temporaryConnectionErrors.has(code);}
module.exports={permitsConversation,accountRestorePermissions,retainAccountLinkOnError};
