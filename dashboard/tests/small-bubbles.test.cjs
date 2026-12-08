'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {smallBubbles}=require('../app/ai/small-bubbles.cjs');
const format=s=>s.replace(/[。，,]+$/u,'').trim();
test('small bubbles split complete thoughts and do not pad a single short sentence',()=>{assert.deepEqual(smallBubbles('我去看看。你等我一下！',{format}),['我去看看','你等我一下！']);assert.deepEqual(smallBubbles('诶嘿，这个有意思',{format}),['诶嘿，这个有意思']);assert.deepEqual(smallBubbles('？',{format}),['？']);});
test('short interjection remains attached and long clauses split only at natural punctuation',()=>{const text='诶嘿，这个故事我以前也听过，不过后面还有一段很有意思的内容，你想继续听吗？';const a=smallBubbles(text,{format});assert(a.length>1);assert(a[0].startsWith('诶嘿，'));assert.equal(a.join('').replace(/[，。]/gu,''),text.replace(/[，。]/gu,''));assert(!a.some(s=>s==='诶嘿'));});
test('advice, study plans and code use unchanged old-layout fallback',()=>{for(const [input,reply] of [['你建议怎么安排','先学基础。再做练习。'],['帮我制定复习计划','每天看一章。周末复习。'],['写一段代码','print(1)\nprint(2)'],['我有点难受','你可以先休息。别勉强自己。'],['讲点东西','```py\nprint(1)\n```']])assert.equal(smallBubbles(reply,{input}),null);});
test('quotes, decimal numbers and source URLs are not torn apart',()=>{assert.deepEqual(smallBubbles('他说“我先走啦。下次再聊”。我就回来了。',{format}),['他说“我先走啦。下次再聊”','我就回来了']);assert.deepEqual(smallBubbles('今天量到3.5米。明天再量。',{format}),['今天量到3.5米','明天再量']);assert.equal(smallBubbles('看 https://example.com/a?x=1 再聊。'),null);});
test('literary mode uses complete sentences, never comma fragments or ellipsis truncation',()=>{const text='雨后的长街很安静，路灯照着湿漉漉的石板，远处传来脚步声。屋檐还在滴水。';const a=smallBubbles(text,{literary:true});assert.deepEqual(a,['雨后的长街很安静，路灯照着湿漉漉的石板，远处传来脚步声。','屋檐还在滴水。']);assert.equal(a.join(''),text);});
