'use strict';
const {dialog, ipcMain} = require('electron');
const {transcribe} = require('./asr.cjs');

function installSpeech(windowFor) {
  let job;
  ipcMain.handle('speech:choose', async event => {
    const win = windowFor();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || job)
      return {ok: false, error: 'liveError'};
    const current = new AbortController();
    job = current;
    try {
      const choice = await dialog.showOpenDialog(win, {properties: ['openFile'], filters: [{name: 'PCM WAV', extensions: ['wav']}]});
      if (choice.canceled || current.signal.aborted) return {ok: true, canceled: true};
      return {ok: true, text: await transcribe(choice.filePaths[0], current.signal)};
    } catch (error) {
      return {ok: false, error: ['wavFormat', 'asrMissing'].includes(error.message) ? error.message : 'liveError'};
    } finally { job = null; }
  });
  return () => { ipcMain.removeHandler('speech:choose'); job?.abort(); };
}
module.exports = {installSpeech};
