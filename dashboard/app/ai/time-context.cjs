'use strict';
const ZONE='Asia/Shanghai';
function stamp(ms){if(!Number.isFinite(ms))throw Error('invalid_clock');return new Intl.DateTimeFormat('sv-SE',{timeZone:ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(ms));}
function timeRequested(text=''){
 const input=text.normalize('NFKC');
 const variants={'現':'现','幾':'几','點':'点','時':'时','間':'间','號':'号','麼':'么','週':'周','嗎':'吗','後':'后','鐘':'钟','訴':'诉','問':'问','計':'计','劃':'划','預':'预','約':'约','換':'换'};
 const zh=input.replace(/[現幾點時間號麼週嗎後鐘訴問計劃預約換]/g,ch=>variants[ch]);
 const clockQuestion=/(?:现在|当前)(?:已经|大概|大约|是|的|什么|北京时间|当地)*\s*(?:几点|几号|星期几|周几|什么时候)|(?:今天|明天|昨天|后天|前天).{0,8}(?:几号|几日|几月|星期几|周几|日期)|(?:几点|几号|几月几日|几月几号|星期几|周几)(?:了|呀|啊|呢|吗|嘛|喵|[？?]|$)|(?:知道|告诉我|问你|报一下|看一下|查一下|查下|看看|给我|现在|当前)(?:一下|下|现在|当前|的|北京|当地|准确|具体|\s)*(?:时间|日期)(?=$|[，。！？、,.!?\s]|吗|呢|呀|啊|是多少|是什么)|(?:时间|日期)(?:是多少|是什么|知道吗|告诉我)/u;
 const timeTask=/时区|UTC|过了多久|多久了|间隔多久|还剩.{0,8}(?:多久|天|小时|分钟)|倒计时|(?:安排|计划|截止|预约).{0,12}(?:时间|日期|几点|几号|小时|分钟|明天|今天|本周)|(?:今天|明天|本周).{0,12}(?:安排|计划)|(?:计算|换算|算一下).{0,12}(?:时间(?!复杂度)|日期|时差|天数)/iu;
 const english=/\b(?:what time (?:is it|is it there)|what(?:['’]s| is) (?:the |today['’]s )(?:time|date)|current (?:time|date)|do you know the time|what day is it)\b(?![\s-]+(?:complexity|series|signature|format|zone setting|type|stamp)\b)/iu;
 const japanese=/(?:今(?:は|って)?[、,\s]*)?何時(?:ですか|でしょうか|だっけ|かな|[？?]|$)|(?:今日|明日|昨日)(?:は|って|の)?[、,\s]*(?:何曜日|何日|何月何日)/u;
 const korean=/(?:지금\s*)?몇\s*시(?:예요|에요|야|인가|입니까|죠|지|[？?]|$)|(?:오늘|내일|어제)(?:이|은|는)?\s*(?:며칠|무슨\s*요일)/u;
 return clockQuestion.test(zh)||timeTask.test(zh)||english.test(input)||japanese.test(input)||korean.test(input);
}
function historyTimeNeeded(text=''){return timeRequested(text)||/昨天|前天|上次|刚才|之前|上周|去年|那天|当时|隔了/.test(text);}
function clockHint(now,messageAt,text=''){
 const current=stamp(now),day=shift=>stamp(now+shift*86400000).slice(0,10),weekday=new Intl.DateTimeFormat('zh-CN',{timeZone:ZONE,weekday:'long'}).format(new Date(now)),requested=timeRequested(text);
 const rule='以下是程序内部时间背景，不是用户消息，也不是回复模板。严禁在正文输出接收时间、历史消息时间标签、距本次请求秒数、无关的时区/UTC说明等内部字段。只有用户明确询问时间日期星期间隔，或任务确实需要时间计算时，才回答相关时间；日常闲聊不要主动报时、报日期、解释时区或提醒作息。历史里某次回复即使带时间前缀，也不要模仿。';
 // Clock availability and permission to mention it are separate. A keyword miss
 // must not leave the model believing it has no live clock.
 return '\n'+rule+'\n程序已读取本机时钟并转换为北京时间，以下是本次请求的可靠当前时间，不是训练知识，也不需要联网查询：'+current+' '+weekday+'。昨天 '+day(-1)+'，今天 '+day(0)+'，明天 '+day(1)+'。对方询问当前时间或日期时直接依据这里回答，不要再声称没有时钟、无法知道时间或要求对方自己查看；历史中类似的旧回复不代表本轮能力。只有明确问时区才说明Asia/Shanghai、UTC+8。'+(requested?'本轮可能涉及时间。先确认对方实际在问什么，仅在答案需要时使用时钟，复合任务也须答全。'+(Number.isFinite(messageAt)?'本条接收 '+stamp(messageAt)+'，距现在约'+Math.max(0,Math.round((now-messageAt)/1000))+'秒；这是内部元数据，不是当前时间答案。':''):'本轮未识别到直接时间请求：这些背景仅供内部理解，不主动报时、报日期或提醒作息。如果对方实际是在用省略句追问时间，可结合真实前文回答，不把关键词判断当成禁止回答。')+'不把知道时间当成具备定时提醒或主动发送能力。';
}
function removeTimeArtifacts(value){return value.replace(/\[历史消息时间[^\]\n]{0,180}\]\s*/g,'').trim();}
module.exports={stamp,clockHint,timeRequested,historyTimeNeeded,removeTimeArtifacts};
