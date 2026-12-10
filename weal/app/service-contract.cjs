'use strict';
const version=require('./package.json').version;
const prefix='/api/v1';
const asrSchema={type:'object',additionalProperties:false,required:['available','models','engine'],properties:{
 available:{type:'boolean'},models:{type:'array',items:{type:'string'}},engine:{type:'string'}
}};
const replyOrigin={type:'object',required:['position','server_id'],properties:{
 position:{type:'integer',minimum:1},server_id:{type:'string',pattern:'^[1-9][0-9]{0,19}$'}
},description:'Incoming message that authorised this automatic reply. Checked against the account, chat and receive binding.'};
const textFields={username:{type:'string'},text:{type:'string'}};
const quoteFields={message:{type:'object',description:'Quote an observed message in its original conversation. Supported originals include private-chat quote cards when permitted by the current connection.',properties:{...textFields,
 position:{type:'integer',minimum:1,description:'Position of the original received message in this account and conversation.'},
 server_id:{type:'string',pattern:'^[1-9][0-9]{0,19}$',description:'Exact decimal server ID. Required for non-text originals and automatic replies.'},
 idempotency_key:{type:'string',minLength:16,maxLength:128}}}};
const accountQuery={parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}}]};
const positionQuery={name:'position',in:'path',required:true,schema:{type:'integer',minimum:1}};
const taskPath={name:'id',in:'path',required:true,schema:{type:'string',format:'uuid'}};
const taskAccountBody={required:true,content:{'application/json':{schema:{type:'object',additionalProperties:false,
 required:['account_id'],properties:{account_id:{type:'string'}}}}}};
const contactFields={username:{type:'string'},nickname:{type:['string','null']},remark:{type:['string','null']}};
const contactCategories=['group','service','deleted','other','friend','enterprise','enterprise_group',
 'subscription','official_service','blocked','former'];
function contactList(mode, properties){
 return {type:'object',required:['account_id','data_mode','data'],properties:{
  account_id:{type:'string'},data_mode:{const:mode},data:{type:'array',maxItems:20000,items:{
   type:'object',required:Object.keys(contactFields),properties
  }}
 }};
}
function sendOperation(id, fields, guarded=false) {
 const schema={type:'object',properties:{account_id:{type:'string'},...fields}};
 if(guarded){
  schema.properties.reply_origin=replyOrigin;
  schema.required=['account_id','reply_origin',...Object.keys(fields)];
 }
 return {post:{operationId:id,requestBody:{content:{'application/json':{schema}}},responses:{
  200:{description:'Account-scoped outbox task'},409:{description:'Quote or idempotency conflict'},
  ...(guarded?{412:{description:'The incoming message no longer belongs to the confirmed receive binding'}}:{})
 }}};
}
function read(id,summary,schema={type:'object'},extra={}){
 return {get:{operationId:id,summary,responses:{200:{description:'OK',content:{'application/json':{schema}}}},...extra}};
}
function receivedMedia(kind){
 const parameters=[positionQuery,...accountQuery.parameters];
 const save={responses:{200:{description:'Saved media asset metadata for this account'}},
   parameters:kind==='emoticon'?[positionQuery]:parameters};
 if(kind==='emoticon')save.requestBody={required:true,content:{'application/json':{schema:{
  type:'object',required:['account_id','request_id'],properties:{account_id:{type:'string'},request_id:{type:'string'}}
 }}}};
 const route={get:{parameters,responses:{200:{description:'Media bytes for an authorised incoming message'}}},post:save};
 if(['video','emoticon'].includes(kind))route.delete={parameters,responses:{200:{description:'Deleted the saved media asset'}}};
 return route;
}
function savedMedia(){
 const parameters=[{name:'asset_id',in:'path',required:true,schema:{type:'string',format:'uuid'}},...accountQuery.parameters];
 return {get:{parameters,responses:{200:{description:'Saved media bytes for this account'}}},
  delete:{parameters,responses:{204:{description:'Deleted the saved media asset'}}}};
}
function uploadMedia(kind,list=false){
 return {...(list?read('list'+kind+'Assets','List unexpired account assets',undefined,accountQuery):{}),post:{
  operationId:'upload'+kind,summary:kind==='audio'?'Save PCM16 WAV (8–96 kHz, mono/stereo, at most 10 minutes)':
   kind==='videos'?'Save H.264/AAC MP4 (1–60 seconds)':kind==='images'?'Decode PNG/JPEG, apply orientation and save a metadata-free PNG':
   kind==='emoticons'?'Validate all GIF frames and save the original GIF':'Save a named file',parameters:accountQuery.parameters,
  requestBody:{required:true,content:{'multipart/form-data':{schema:{type:'object',additionalProperties:false,
   required:['file'],properties:{file:{type:'string',format:'binary'}}}}}},
  responses:{201:{description:'Asset stored for 24 hours; sent is false. At most '+(kind==='emoticons'?'1':'8')+' MiB per upload.'},
   403:{description:'Account-scoped media:write permission required'},415:{description:'Unsupported media'},
   429:{description:'Account quota or upload concurrency exceeded'}}
 }};
}
const historyModes=['imported_snapshot','weal_local_archive'];
const historyScopes=['messages:read','contacts:read','sessions:read'];
const pageCursor={type:['string','null'],maxLength:1024};
const pageLimit={type:'integer',minimum:1,maximum:100};
const requestId={type:'string',pattern:'^[A-Za-z0-9-]{16,80}$'};
const historyPageSchema={type:'object',required:['account_id','data_mode','data','next_cursor','historical_complete'],properties:{
 account_id:{type:'string'},data_mode:{enum:[...historyModes,'mixed_local_history']},data:{type:'array',items:{type:'object'}},
 next_cursor:pageCursor,historical_complete:{const:false}
}};
function historyGet(id,summary,scope,hasSource){
 return {get:{operationId:id,summary,description:'Management token with '+scope+' for the requested account.',
  parameters:[...accountQuery.parameters,
   {name:'mode',in:'query',schema:{enum:historyModes}},
   ...(hasSource?[{name:'source_id',in:'query',schema:{type:'string'}}]:[]),
   {name:'search_query',in:'query',schema:{type:'string'}},{name:'cursor',in:'query',schema:pageCursor},
   {name:'limit',in:'query',schema:pageLimit}],
  responses:{200:{description:'Account-scoped saved data with source labels',content:{'application/json':{schema:historyPageSchema}}},
   403:{description:'History permission required'},404:{description:'Selected source unavailable'}}
 }};
}
const browseRequestSchema={type:'object',additionalProperties:false,required:['account_id','request'],properties:{
 account_id:{type:'string'},request:{type:'object',additionalProperties:false,required:['request_id','mode','direction','query'],properties:{
  request_id:requestId,mode:{enum:historyModes},source_id:{type:['string','null']},direction:{enum:['latest','older','newer','around']},
  anchor_id:{type:['string','null']},anchor_timestamp:{type:['integer','null'],minimum:0},
  query:{type:'object',additionalProperties:false,properties:{
   conversation_id:{type:['string','null']},sender_id:{type:['string','null']},message_type:{type:['integer','null']},
   search:{type:['string','null']},from:{type:['integer','null']},until:{type:['integer','null'],description:'Exclusive upper timestamp'},
   cursor:pageCursor,limit:pageLimit
  }}
 }}
}};
function historyBrowse(id,summary,pages){
 return {post:{operationId:id,summary,description:'Management token with '+historyScopes.join(', ')+' for the account.',
  requestBody:{required:true,content:{'application/json':{schema:browseRequestSchema}}},
  responses:{200:{description:'Page from the selected local data',content:{'application/json':{schema:{
   type:'object',required:['data','context','historical_complete',...pages],properties:{
    data:{type:'array',items:{type:'object'}},context:{type:'object'},historical_complete:{const:false},
    ...Object.fromEntries(pages.map(name=>[name,pageCursor]))
   }
  }}}},403:{description:'History permissions required'},404:{description:'Selected source or anchor unavailable'},
  409:{description:'Query canceled'},501:{description:'Live WeChat reading is unavailable'}}
 }};
}
module.exports={openapi:'3.1.0',info:{title:'WeAL local API',version},security:[{bearer:[]}],
 components:{securitySchemes:{bearer:{type:'http',scheme:'bearer'}}},paths:{
 '/health':read('health','Local process liveness',undefined,{security:[]}),
 [prefix+'/messages/recovered']:read('recoveredMessages','Read stored recovery batches. These are history, not reply origins.',undefined,accountQuery),
 [prefix+'/messages/recovered/status']:read('recoveredStatus','Read local recovery progress. Historical completeness is never implied.',undefined,accountQuery),
 [prefix+'/messages/recovered/stream']:read('recoveredStream','Stream account-scoped messages.recovered and recovery.status events.',undefined,accountQuery),
 [prefix+'/sources']:historyGet('listHistorySources','List WeAL saved records and explicitly imported snapshot sources','sources:read',false),
 [prefix+'/contacts']:historyGet('readHistoryContacts','Read contacts from the selected saved source','contacts:read',true),
 [prefix+'/sessions']:historyGet('readHistorySessions','Read sessions and historical summaries from the selected saved source','sessions:read',true),
 [prefix+'/browse/conversations']:historyBrowse('browseHistoryConversations','Browse conversations saved in one account',['next_cursor']),
 [prefix+'/browse/messages']:historyBrowse('browseHistoryMessages','Browse a saved conversation in one account',['older_cursor','newer_cursor']),
 [prefix+'/accounts']:read('listAccounts','List accounts authorized to this grant with accounts:read',{
   type:'object',required:['data'],properties:{data:{type:'array',items:{type:'object',
    required:['id','label','state','created_at'],properties:{id:{type:'string'},label:{type:'string'},
     state:{enum:['registered','ready']},created_at:{type:'string',format:'date-time'}}}}}
 }),
 [prefix+'/connections']:read('getReceiveBinding','Read the authorised receiver identity and last stored position',{
   type:'object',required:['current_connection','data'],properties:{
     current_connection:{type:'object',required:['account_id','selection_required'],properties:{account_id:{type:'string'},selection_required:{const:false}}},
     data:{type:'object',required:['account_id','weal_binding'],properties:{account_id:{type:'string'},installation:{type:'object',properties:{version:{type:'string'}}},
       weal_binding:{type:'object',required:['version','self','receive_cursor'],properties:{version:{const:1},self:{type:'string'},
         receive_grant_id:{type:'string',pattern:'^[a-f0-9]{24}$',description:'Non-secret identifier of the authorised read grant. Also indicates support for live_only recovery pages.'},
         reply_origin:{type:'boolean',description:'Supports checking the original incoming message on text and quote submissions.'},
         quote_media_kinds:{type:'array',uniqueItems:true,items:{enum:['image','file','emoticon','voice','video']},
           description:'Authorized media categories for quote replies to a recorded original.'},
         receive_cursor:{type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER,description:'Latest stored position for this account, or zero for an empty inbox.'}}}}}
   }},{parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}}]}),
 [prefix+'/connections/native-identity']:read('getNativeConnectionIdentity',
   'Verify the current native login with connections:read and messages:read',{
    type:'object',required:['data'],properties:{data:{type:'object',required:['version','account_id','self'],
     properties:{version:{const:1},account_id:{type:'string'},self:{type:'string',minLength:1,maxLength:127}}}}
 }, accountQuery),
 [prefix+'/contacts/directory']:read('readSelectedChatNames','Read the authorized local contact directory with directory:read',
   contactList('local_categorized_directory',{...contactFields,category:{enum:contactCategories,
     description:'Included when the grant authorizes categories. Older name-only grants omit it.'}}), accountQuery),
 [prefix+'/contacts/friends']:read('readLocalFriends','Read authorized local friends with friends:read',
   contactList('local_friend_directory',contactFields), accountQuery),
 [prefix+'/contacts/group-names']:read('readLocalGroupNames','Read authorized local group names with group-names:read',{
   type:'object',required:['account_id','data'],properties:{account_id:{type:'string'},
     data:{type:'object',maxProperties:20000,additionalProperties:{type:'string'}}}
 }, accountQuery),
 [prefix+'/messages/native']:read('readNativeMessages','Read account-scoped messages in position order',undefined,{parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}},{name:'after',in:'query',schema:{type:'integer',minimum:-1}},{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:200}},{name:'live_only',in:'query',schema:{type:'string',enum:['1']},description:'With a nonnegative cursor, omit messages outside the live ten-second window.'}]}),
 [prefix+'/messages/native/stream']:{get:{operationId:'subscribeNativeMessages',parameters:[{name:'account_id',in:'query',required:true,schema:{type:'string'}},{name:'after',in:'query',schema:{type:'integer',minimum:0}}],responses:{200:{description:'Receiver health and new message notifications',content:{'text/event-stream':{schema:{type:'string'}}}}}}},
 [prefix+'/messages/send-text']:sendOperation('sendText',{...textFields,
   wait_seconds:{type:'integer',minimum:0,maximum:120,default:30,description:'Draft-only tokens can wait for local approval or use 0 for an immediate task status.'}}),
 [prefix+'/messages/send/quote']:sendOperation('sendQuote',quoteFields),
 [prefix+'/messages/send-text/from-message']:sendOperation('replyToMessage',textFields,true),
 [prefix+'/messages/send/quote/from-message']:sendOperation('quoteReplyToMessage',quoteFields,true),
 [prefix+'/outbox']:read('listSends','List drafts owned by this token with operations:read',undefined,accountQuery),
 [prefix+'/outbox/history']:read('listSendHistory','Page through this token’s draft and submission history with operations:read',undefined,{
  parameters:[...accountQuery.parameters,{name:'before',in:'query',schema:{type:'integer',minimum:1}},
    {name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:200,default:100}}]}),
 [prefix+'/outbox/{id}']:{...read('getSendStatus','Read the last provider receipt for this task'),
  parameters:[taskPath,...accountQuery.parameters],delete:{operationId:'cancelSend',summary:'Cancel a pending task created by this token',
    responses:{200:{description:'Canceled before submission'},409:{description:'The task is already submitted or terminal'}}}},
 [prefix+'/outbox/{id}/submit']:{parameters:[taskPath],post:{operationId:'submitSend',
   summary:'Submit a task created by this token with messages:execute',requestBody:taskAccountBody,
   responses:{200:{description:'The task state, which may await native result evidence'},403:{description:'Execution permission required'}}}},
 [prefix+'/outbox/{id}/reconcile']:{post:{operationId:'reconcileReceipt',responses:{200:{description:'Last receipt reported by the bound transport'}}}},
 ...Object.fromEntries(['messages/send-image','messages/send-emoticon'].map(route=>[prefix+'/'+route,{post:{responses:{200:{description:'Account-scoped send task'}}}}])),
 ...Object.fromEntries(['image','emoticon','file','video'].map(kind=>[prefix+'/messages/native/{position}/'+kind,receivedMedia(kind)])),
 ...Object.fromEntries(['files','videos','audio','images','emoticons'].map(kind=>[prefix+'/media/'+kind,uploadMedia(kind,!['videos','emoticons'].includes(kind))])),
 ...Object.fromEntries(['files','videos','emoticons','audio','images'].map(kind=>[prefix+'/media/'+kind+'/{asset_id}',savedMedia()])),
 [prefix+'/audio/transcribe']:{post:{operationId:'transcribeReceivedVoice',responses:{200:{description:'Offline transcript for an authorised received voice position'}}}},
 [prefix+'/browse/cancel']:{post:{operationId:'cancelVoiceRequest',summary:'Cancel an owned history query or an authorized voice transcription',
  requestBody:{required:true,content:{'application/json':{schema:{
   type:'object',additionalProperties:false,required:['account_id','request_id'],properties:{account_id:{type:'string'},request_id:requestId}
  }}}},responses:{200:{description:'Cancellation requested for this token and account'},403:{description:'Query or voice permission required'}}}},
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
