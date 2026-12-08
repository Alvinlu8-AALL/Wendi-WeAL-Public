'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {clockHint,stamp}=require('../app/ai/time-context.cjs');
test('Shanghai midnight anchors yesterday/today/tomorrow independently of host timezone',()=>{
 const at=Date.parse('2026-11-10T16:00:01Z'),hint=clockHint(at,at-2000,'现在几点');assert(hint.includes('2026-11-11 00:00:01'));assert(hint.includes('昨天 2026-11-10'));assert(hint.includes('明天 2026-11-12'));assert(hint.includes('2026-11-10 23:59:59'));assert(hint.includes('约2秒'));assert.equal(stamp(at),'2026-11-11 00:00:01');
});
test('calendar references handle month/year and leap day',()=>{assert(clockHint(Date.parse('2027-01-01T00:00:00+08:00')).includes('昨天 2026-12-31'));assert(clockHint(Date.parse('2028-03-01T00:00:00+08:00')).includes('昨天 2028-02-29'));});

test('clock stays available internally without authorizing unsolicited time in casual chat',()=>{
 const {timeRequested,historyTimeNeeded,removeTimeArtifacts}=require('../app/ai/time-context.cjs');const at=Date.parse('2026-11-11T12:34:56+08:00');
 for(const input of ['你好','今天好累','我今天复习物理','写一段随笔','我的计划变了','这个预约取消了','时间过得好快']){assert(!timeRequested(input));const hint=clockHint(at,at-10000,input);assert(hint.includes('12:34:56'));assert(hint.includes('不主动报时、报日期或提醒作息'));assert(!hint.includes('本条接收'));}
 assert(timeRequested('现在几点了'));assert(timeRequested('今天星期几'));assert(historyTimeNeeded('我昨天说了什么'));
 assert.equal(removeTimeArtifacts('[历史消息时间 2026-11-11 12:34:56 Asia/Shanghai，距本次请求约2秒]\n你好'),'你好');assert.equal(removeTimeArtifacts('平抛运动时间是2秒'),'平抛运动时间是2秒');
});
test('natural clock questions no longer depend on the exact phrase now what time',()=>{
 const {timeRequested}=require('../app/ai/time-context.cjs');
 for(const input of ['你知道时间吗','你知道现在幾点了嗎','現在幾點了嗎','溫迪，告訴我時間','温迪，告诉我时间','你知道现在是什么时候吗','今天几月几日','几号了','几点呀','现在的日期是什么','what time is it?','Do you know the time?','帮我安排明天的复习时间'])assert(timeRequested(input),input);
 const hint=clockHint(Date.parse('2026-11-13T17:30:00+08:00'),undefined,'那现在呢');assert(hint.includes('17:30:00'));assert(hint.includes('历史中类似的旧回复不代表本轮能力'));assert(hint.includes('省略句追问时间'));
});

test('clock routing distinguishes asking the time from availability or technical terminology',()=>{
 const {timeRequested}=require('../app/ai/time-context.cjs');
 for(const input of ['我现在没时间，晚点聊','你现在有时间吗','这个算法的时间复杂度是多少','What time complexity does this algorithm have?','Do you know the time complexity of sorting?','今は時間がない','지금은 시간이 없어'])assert.equal(timeRequested(input),false,input);
 for(const input of ['今、何時ですか','今日は何曜日？','지금 몇 시예요?','오늘이 며칠이야?','你现在有时间吗？顺便告诉我现在几点','What time is it now?'])assert.equal(timeRequested(input),true,input);
});
