'use strict';
const version=require('./package.json').version;
const prefix='/api/v1';
const asrSchema={type:'object',additionalProperties:false,required:['available','models','engine'],properties:{
 available:{type:'boolean'},models:{type:'array',items:{type:'string'}},engine:{type:'string'}
}};
function read(id,summary,schema={type:'object'},extra={}){
 return {get:{operationId:id,summary,responses:{200:{description:'OK',content:{'application/json':{schema}}}},...extra}};
}
module.exports={openapi:'3.1.0',info:{title:'WeAL local API',version},security:[{bearer:[]}],
 components:{securitySchemes:{bearer:{type:'http',scheme:'bearer'}}},paths:{
 '/health':read('health','Local process liveness',undefined,{security:[]}),
 [prefix+'/connections']:read('getReceiveBinding','Read the account bound to the authorised receiver',undefined,{parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}}]}),
 [prefix+'/messages/native']:read('readNativeMessages','Read account-scoped messages in position order',undefined,{parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}},{name:'after',in:'query',schema:{type:'integer',minimum:-1}},{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:200}}]}),
 [prefix+'/messages/native/stream']:{get:{operationId:'subscribeNativeMessages',parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}},{name:'after',in:'query',schema:{type:'integer',minimum:0}}],responses:{200:{description:'Receiver health and new message notifications',content:{'text/event-stream':{schema:{type:'string'}}}}}}},
 [prefix+'/messages/send-text']:{post:{operationId:'sendText',responses:{200:{description:'Account-scoped outbox task'}}}},
 [prefix+'/messages/send/quote']:{post:{operationId:'sendQuote',requestBody:{content:{'application/json':{schema:{type:'object',properties:{account_id:{type:'string'},message:{type:'object',properties:{username:{type:'string'},position:{type:'integer'},server_id:{type:'string'},text:{type:'string'},idempotency_key:{type:'string'}}}}}}}},responses:{200:{description:'Account-scoped outbox task'}}}},
 [prefix+'/outbox/{id}']:read('getSendStatus','Read the last provider receipt for this task'),
 [prefix+'/outbox/{id}/reconcile']:{post:{operationId:'reconcileReceipt',responses:{200:{description:'Last receipt reported by the bound transport'}}}},
 ...Object.fromEntries(['media/images','media/emoticons','messages/send-image','messages/send-emoticon'].map(route=>[prefix+'/'+route,{post:{responses:{200:{description:route.startsWith('media/')?'Temporarily stored asset with hash and expiry':'Account-scoped send task'}}}}])),
 ...Object.fromEntries(['image','emoticon','file','video'].map(kind=>[prefix+'/messages/native/{position}/'+kind,{get:{parameters:[{name:'position',in:'path',required:true,schema:{type:'integer',minimum:1}},{name:'account_id',in:'query',required:true,schema:{type:'string'}}],responses:{200:{description:'Media bytes for an authorised incoming message'}}}}])),
 [prefix+'/audio/transcribe']:{post:{operationId:'transcribeReceivedVoice',responses:{200:{description:'Offline transcript for an authorised received voice position'}}}},
 [prefix+'/browse/cancel']:{post:{operationId:'cancelVoiceRequest',responses:{200:{description:'Cancel matching voice job if still active'}}}},
 [prefix+'/status']:read('status','WeAL service and WeChat connection status'),
 [prefix+'/capabilities']:read('listCapabilities','Implemented WeAL capabilities'),
 [prefix+'/openapi.json']:read('getOpenApi','WeAL API contract'),
 [prefix+'/audio/asr-status']:read('offlineAsrStatus','Installed offline speech recognizer',asrSchema),
 [prefix+'/service-events']:read('listServiceEvents','Read local service events after a cursor',undefined,{parameters:[
  {name:'after',in:'query',schema:{type:'integer',minimum:0,default:0}},
  {name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:200,default:100}}
 ]}),
 [prefix+'/events/stream']:{get:{operationId:'streamEvents',summary:'Stream live service events or resume after an event ID',parameters:[{name:'Last-Event-ID',in:'header',schema:{type:'string',pattern:'^[0-9]{1,16}$'}}],responses:{400:{description:'Invalid cursor'},403:{description:'Replay permission required'},409:{description:'Cursor ahead of journal or more than 200 pending events; use service-events to catch up'},200:{description:'Service events',content:{'text/event-stream':{schema:{type:'string'}}}}}}}
}};
