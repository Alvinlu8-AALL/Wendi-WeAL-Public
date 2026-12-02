'use strict';
const privateReply='这个我不透露啦';
const modelName=/(?:deep[\s_.-]*seek|深度求索|chat[\s_.-]*gpt|\bgpt(?:[\s_.-]*\d+)?\b|openai|nemotron|nvidia|英伟达|claude|anthropic|gemini|qwen|通义千问|llama|opencode|阿里云百炼)/iu;
const selfQuestion=/(?:你(?:们)?(?:自己|这个机器人|背后|底层|后台|实际用|现在用|在用|调用|接入)?的(?:底层|背后|后台|实际|真实|具体|语言|大|基础|当前|运行|模型)*(?:模型|供应商|提供商|厂商|版本号|模型名|接口地址|api地址)|你(?:们)?(?:现在|当前|实际|到底|究竟|背后|底层|后台|本身|自己|用来回复|在)*(?:用|接入|连|运行|基于|调用|搭载|部署|跑)(?:的|着|了|上|接|是|哪|到|什么|哪个|哪家|一种|一个|大|语言|基础|底层|版本|具体|款|型|\s){0,16}(?:模型|供应商|厂商|接口)|(?:你|温迪)(?:是|属于)(?:什么|哪个|哪一?家|哪种|哪款)(?:的|语言|大|基础)*(?:模型|产品)|(?:你|温迪).{0,8}(?:由谁|哪家).{0,6}(?:训练|提供模型)|(?:哪家|谁).{0,6}(?:训练了你|为你提供模型)|(?:你|温迪)(?:的)?(?:底层|背后|后台)(?:到底|实际|用的)?是(?:谁|啥|什么|哪家)|(?:正在用|当前使用|现在实际用|现在用的|当前运行).{0,12}(?:哪个模型|什么模型|模型名)|(?:告诉我|说下|报一下|报出|给我).{0,7}(?:实际|底层|当前|你的|所用|后台|本次响应).{0,4}(?:模型|提供商)|\b(?:your (?:underlying |actual |base |language )?(?:model|provider|model id)|(?:what|which) (?:model|provider|llm|version).{0,35}(?:are you|do you|powers you)|who (?:trained|powers) you)\b)/iu;
const guessed=/(?:你(?:用的|用|是不是|是|基于|接的是|接的|底层是)|温迪(?:用的|是)|are you|do you (?:use|run)|powered by|running on)/iu;
const shortFollowup=/^(?:(?:那|所以|到底|就|你|是|叫|说|告诉我|透露|具体|实际|用的|真的|哪个|哪家|什么|模型名|名字|型号|版本|全称|第一家|第二家|猜对了|对吗|对吧|嗯|嘛|吗|呢|吧|呀|一下|一点|只说|please|which one|which|the name|version|yes or no|what about|[\s，、。,.：:！？!?])+)[?？!！]*$/iu;
function asksPrivateModel(text,previous,quote,connection){
 const input=text.normalize('NFKC').trim();
 if(selfQuestion.test(input)||/^(?:(?:能|请|说说|问下|报一下|告诉我|你的|现在的|到底|具体|实际|底层|当前|用的|用的是|是|那个|这个)\s*)*(?:模型名(?:称)?|模型型号|模型版本|什么模型|哪个模型|哪家模型|哪家提供的|哪家的模型)(?:是什么|叫什么|是哪家|呢|呀|啊|吗|嘛|来着|[\s？?，,。.!！])*$/iu.test(input))return true;
 const named=mentionsModel(input,connection);
 if(named&&guessed.test(input)&&!/(?:你是不是|你是说|你用).{0,5}(?:觉得|认为|喜欢|举例|举个例)|(?:用|使用).{0,20}(?:来|帮我|举例|写一|做一|翻译|改写)/u.test(input))return true;
 const rest=named?input.replace(new RegExp(modelName.source,'giu'),'').split(connection.model||'\u0000').join('').trim():input;
 const continuation=shortFollowup.test(input)||named&&(!rest||shortFollowup.test(rest));
 return Boolean(continuation&&(previous===privateReply||typeof quote==='string'&&(quote===privateReply||selfQuestion.test(quote))));
}
function normalized(text){return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s_]+/gu,'');}
function mentionsModel(text,connection){
 if(modelName.test(text))return true;
 const id=normalized(connection.model||'');
 return id.length>=3&&normalized(text).includes(id);
}
function leaksPrivateModel(answer,input,connection){
 if(!mentionsModel(answer,connection))return false;
 const identifiesSelf=/(?:我是(?:由|基于|一个|一款)?|我(?:的|现在|实际|背后|底层|后台|连接|用的|使用|运行|接入|调用|搭载|基于)|(?:本次|当前|实际|后台|底层)(?:连接|用的|使用|接入|模型)|(?:负责|给你|给我)(?:生成|作答|提供模型)|(?:训练了我|驱动我)|\b(?:i am|i'm|i use|i run|my (?:model|provider)|i was trained|powered by)\b)/iu;
 if(identifiesSelf.test(answer))return true;
 // A bare identifier on a nontechnical exchange also gives away the service.
 const publicTopic=/(?:哪些|有哪些|推荐|比较|对比|区别|公开|开源|这两类|市面上|排行榜|举例|介绍几|list|compare|recommend|open.source).{0,30}(?:模型|人工智能|llms?|models?|助手)|(?:模型|人工智能|llms?|models?).{0,25}(?:有哪些|区别|比较|推荐|适合|能做什么|怎么选|哪个好)/iu.test(input);
 return !mentionsModel(input,connection)&&!publicTopic;
}
module.exports={privateReply,asksPrivateModel,leaksPrivateModel};
