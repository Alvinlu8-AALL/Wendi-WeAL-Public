'use strict';
const rows={
 not_configured:['QQ音樂還沒授權，先在溫迪的QQ音樂頁設定吧','QQ Music needs authorization in Wendi’s QQ Music settings first','先に温迪のQQ音楽設定で連携してね','먼저 온디의 QQ 음악 설정에서 연결해 줘'],
 disabled:['QQ音樂查詢還沒開啟','QQ Music search is currently turned off','QQ音楽の検索がまだオフになっているよ','QQ 음악 검색이 아직 꺼져 있어'],
 invalid_keywords:['只發想聽的歌名、歌手或曲風就好','Just give me a song title, artist or style','聴きたい曲名、アーティスト、ジャンルだけ教えてね','듣고 싶은 곡 제목이나 가수, 장르만 알려 줘'],
 unclear_music_terms:['想找哪首歌，或者想聽什麼風格？','Which song or style did you have in mind?','どの曲か、どんなジャンルを探そうか？','어떤 곡이나 장르를 찾을까?'],
 unauthorized:['QQ音樂授權沒通過，請在本機檢查一下','QQ Music authorization failed; check the local settings','QQ音楽の認証が通らなかったので、アプリの設定を確認してね','QQ 음악 인증이 안 됐어. 앱 설정을 확인해 줘'],
 empty:['沒找到合適的歌，換個歌名或歌手試試？','I couldn’t find a match. Try another title or artist?','見つからなかったよ。別の曲名かアーティストで探してみる？','맞는 곡을 못 찾았어. 다른 제목이나 가수로 찾아볼까?'],
 no_new_track:['這個條件下暫時沒找到另一首，要換個曲風嗎？','I couldn’t find another track with those filters. Try a different style?','同じ条件で別の曲が見つからなかったよ。ジャンルを変えてみる？','이 조건으로 다른 곡을 못 찾았어. 장르를 바꿔볼까?'],
 rate_limited:['QQ音樂現在有點忙，晚點再試吧','QQ Music is limiting requests. Let’s try again later','QQ音楽のリクエスト制限にかかったよ。少し後で試そう','QQ 음악 요청 제한에 걸렸어. 조금 뒤에 다시 해보자'],
 busy:['這會兒搜歌有點多，稍等一下吧','There are a few searches in progress. Give it a moment','今は検索が重なっているから、少し待ってね','지금 검색이 몰렸어. 잠깐 기다려 줘'],
 timeout:['QQ音樂暫時沒回音，等會兒再找吧','QQ Music hasn’t responded yet. Let’s try again later','QQ音楽からまだ応答がないよ。少し後で探そう','QQ 음악에서 아직 응답이 없어. 조금 뒤에 다시 찾아보자'],
 unavailable:['QQ音樂這次沒查成，晚點再試試吧','QQ Music search didn’t complete. Let’s try again later','今回はQQ音楽の検索が完了しなかったよ。後でもう一度試そう','이번 QQ 음악 검색은 완료되지 않았어. 나중에 다시 해보자']
};
function localizedFailure(status,locale){
 const i=locale==='zh-Hant'?0:/^en(?:-|$)/.test(locale||'')?1:locale==='ja'?2:locale==='ko'?3:-1;
 return i<0?null:(rows[status]||rows.unavailable)[i];
}
module.exports={localizedFailure};
