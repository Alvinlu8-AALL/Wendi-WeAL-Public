'use strict';
const {createHash}=require('node:crypto');

// A preset for the existing authenticated Bot API, not a second protocol.
async function issueWendiGrant(backend, start, clipboard){
 const session=backend.receive.session;
 if(!session || typeof session.sender?.text!=='function' ||
    !await backend.receive.verified(session) || session!==backend.receive.session)throw Error('pairNeedsSend');
 if(!backend.server?.listening)await start();
 // Starting the API must not let an account transition authorize another session.
 if(session!==backend.receive.session || !await backend.receive.verified(session))throw Error('pairNeedsSend');
 const grant=backend.grant('温迪',{receive:true,send:true,directory:!!session.contactDirectory?.length});
 try{
  const text=JSON.stringify(grant,null,2);
  clipboard.writeText(text);
 }catch{
  const hash=createHash('sha256').update(grant.headers.Authorization.slice(7)).digest('hex');
  const row=backend.db.prepare('SELECT id FROM grants WHERE hash=?').get(hash);
  if(row)backend.revoke(row.id);
  throw Error('pairClipboardFailed');
 }
}
module.exports={issueWendiGrant};
