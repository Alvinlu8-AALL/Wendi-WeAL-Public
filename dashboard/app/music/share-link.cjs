'use strict';

const {plain} = require('../agent/encyclopedia.cjs');

function songs(rows) {
 if (!Array.isArray(rows)) return [];
 const seen = new Set();
 const result = [];
 for (const row of rows.slice(0, 40)) {
  const mid = row?.songMid;
  if (typeof mid !== 'string' || !/^[A-Za-z0-9]{10,32}$/.test(mid) || seen.has(mid)) continue;
  const songName = plain(row.songName, 100);
  const singerName = plain(row.singerName, 120);
  const albumName = plain(row.albumName, 60);
  if (!songName || !singerName) continue;
  seen.add(mid);
  result.push({songMid: mid, songName, singerName, albumName, url: 'https://i2.y.qq.com/a/song/' + mid});
 }
 return result;
}

function shareMessage(song,locale='zh-Hans') {
 const title = '《' + song.songName + '》';
 let artist = song.singerName + '演唱';
 let intro = song.albumName ? artist + '，收录于《' + song.albumName + '》' : '这是' + song.singerName + '演唱的版本';
 if(locale==='zh-Hant'){artist=song.singerName+'演唱';intro=song.albumName?artist+'，收錄於《'+song.albumName+'》':'這是'+song.singerName+'演唱的版本';}
 else if(/^en(?:-|$)/.test(locale)){artist='By '+song.singerName;intro=artist+(song.albumName?' · Album: '+song.albumName:'');}
 else if(locale==='ja'){artist='アーティスト：'+song.singerName;intro=artist+(song.albumName?'\nアルバム：'+song.albumName:'');}
 else if(locale==='ko'){artist='아티스트: '+song.singerName;intro=artist+(song.albumName?'\n앨범: '+song.albumName:'');}
 const message = [title, intro, song.url].join('\n');
 // A single WeChat text part has a 900-byte transport budget.
 return Buffer.byteLength(message) <= 900 ? message : [title, artist, song.url].join('\n');
}

module.exports = {songs, shareMessage};
