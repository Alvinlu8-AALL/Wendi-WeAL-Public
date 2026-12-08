const {test}=require('node:test'),assert=require('node:assert/strict');const {compactReply,splitReply}=require('../app/ai/reply-style.cjs');
const normal={sentenceFirst:true};const literary={sentenceFirst:true,literary:true,preserveParagraphs:true};
test('an entire sentence longer than the old character target remains intact',()=>{const text='我先把今天遇到的事情慢慢讲清楚，再说我为什么会有这样的感受，最后把真正想告诉你的意思完整说出来';assert(Array.from(text).length>30);assert.deepEqual(splitReply(text,30,normal),[text]);});
test('literary paragraphs are preserved and not forced into 150-character fragments',()=>{const paragraph='雨落在青石板路上，路灯把水痕照得很亮。'.repeat(7);const text=paragraph+'\n\n'+'我在巷口站了一会儿，等最后一阵风从身边过去。';const full=compactReply(text,150,literary);assert(full.length>150);const parts=splitReply(full,150,literary);assert.deepEqual(parts,[full]);assert(parts[0].includes('\n\n'));});
test('poetry retains intentional line breaks',()=>{const text='雨落在旧路上\n风穿过空巷\n灯光慢慢亮起来';assert.equal(compactReply(text,150,literary),text);assert.deepEqual(splitReply(text,150,literary),[text]);});
test('genuine transport overflow splits at complete sentences without losing content or adding ellipsis',()=>{const sentence='雨后的石板路映着路灯，我沿着巷子走了一段，听见屋檐还在滴水。';const text=Array(25).fill(sentence).join('');const parts=splitReply(text,150,literary);assert(parts.length>1);assert(parts.every(p=>Buffer.byteLength(p)<=900&&p.endsWith('。')));assert.equal(parts.join(''),text);assert(!parts.join('').includes('…'));});
test('the requested conversational two-bubble example still works with complete-sentence priority',()=>{const s=compactReply('可以呀，需要写什么类型的？比如剧情、随笔，还是什么具体主题？',30,normal);assert.deepEqual(splitReply(s,30,normal),['可以呀，需要写什么类型的','比如剧情、随笔，还是什么具体主题？']);});
test('daily wire overflow chooses an earlier complete sentence before a later comma',()=>{
 const first='这一段先把背景完整说明。'.repeat(10),last='接下来'+('详细内容，'.repeat(70))+'最后说完';const p=splitReply(first+last,23,normal);assert.equal(p[0],first.replace(/。$/u,''));assert(p.every(x=>Buffer.byteLength(x)<=900));assert.equal(p.join('').replace(/[。，]/gu,''),(first+last).replace(/[。，]/gu,''));
});
test('long document replies prefer two complete paragraphs, not character fragments',()=>{
 const a='这部分介绍运动的基本条件，先理解题目给出的信息。'.repeat(4),b='这部分说明误差来源，最后给出复习时应该注意的重点。'.repeat(4),opts={...normal,preserveParagraphs:true,paragraphFirst:true};
 const text=compactReply(a+'\n\n'+b,150,opts),parts=splitReply(text,150,opts);assert.equal(parts.length,2);assert.deepEqual(parts,[a.replace(/。$/u,''),b.replace(/。$/u,'')]);assert(parts.every(p=>Buffer.byteLength(p)<=900));
});
test('English sentences split naturally without splitting decimals, abbreviations or URL components',()=>{
 const {sentences}=require('../app/ai/sentence-parts.cjs');const text='Dr. Lin measured 9.8 m/s. Next see https://example.com/a. Finally compare results.';assert.deepEqual(sentences(text),['Dr. Lin measured 9.8 m/s.',' Next see https://example.com/a.',' Finally compare results.']);
});

test('formula detector reads notation in the answer and ignores ordinary dates and links',()=>{
 const {hasFormula}=require('../app/ai/sentence-parts.cjs');
 for(const text of ['f(−x) = −f(x)','x²','点在 f(x) 上','5 × 2','a + b','\\frac{a}{b}','\\(\\theta\\)','∑','3/4','a₁','$x$','代入f(x)'])assert(hasFormula(text),text);
 for(const text of ['奇函数的图像关于原点对称。','日程是 2026-12-06','参考 https://test.invalid/a-b?q=c','well-known','1.21 版本','收到=好的'])assert(!hasFormula(text),text);
});
test('formula bubbles use a 150-character target at natural boundaries, without losing math',()=>{
 const {formulaParts}=require('../app/ai/sentence-parts.cjs');
 const sentence='把这组数代进式子 f(x) = x² + 1，再把横坐标取反，就能比较对应的两个值。';
 const long=sentence.repeat(12),result=formulaParts(long);
 assert(result.length>=3);assert(result.every(p=>Array.from(p).length<=150&&p.endsWith('。')));assert.equal(result.join(''),long);
 assert.deepEqual(formulaParts(sentence),[sentence]);
 const block='\\[\\begin{aligned}\na &= b+c \\\\\nd &= e-f\n\\end{aligned}\\]';
 const marked=sentence.repeat(3)+'\n\n'+block+'\n'+sentence.repeat(4);
 assert(formulaParts(marked).some(x=>x.includes(block)));
 const one='\\['+'a+'.repeat(83)+'b\\]';assert.deepEqual(formulaParts(one),[one]);
 const overflow='📐'.repeat(260);assert(formulaParts(overflow).every(x=>Buffer.byteLength(x)<=900));assert.equal(formulaParts(overflow).join(''),overflow);
});

test('ordinary ranges, match scores and A/B testing are not standalone arithmetic',()=>{
 const {hasFormula}=require('../app/ai/sentence-parts.cjs');
 for(const text of ['3-5天就到了','昨晚比分是 2-1','The score was 3-1.','It takes 3-5 days','套餐 A/B 都可以','A/B testing','A/B 测试','花了 $12，另一个 $25'])assert.equal(hasFormula(text),false,text);
 for(const text of ['x < 0','α = β','α + β','0 < x < 5','n! 表示阶乘','5! 再乘以 2','3-5','A/B','比分 2-1，再看 x < 0'])assert.equal(hasFormula(text),true,text);
});
test('a long sentence leaves a fitting inline formula intact even when it crosses the wire boundary',()=>{
 const {formulaParts}=require('../app/ai/sentence-parts.cjs');
 const equation='\\('+('a+'.repeat(87))+'b\\)';
 const original='沿着曲线继续观察'.repeat(34)+equation+'这个式子一起比较。';
 const parts=formulaParts(original);assert(parts.some(p=>p.includes(equation)));assert.equal(parts.join(''),original);assert(parts.every(p=>Buffer.byteLength(p)<=900));
});
