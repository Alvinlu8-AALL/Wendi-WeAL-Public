'use strict';
const fs = require('node:fs/promises');

async function chooseArchive(win, operation, dialog, openArchive) {
  const filters = [{name: 'WeAL JSON', extensions: ['json']}];
  if (operation === 'import') {
    const choice = await dialog.showOpenDialog(win, {properties: ['openFile'], filters});
    if (choice.canceled) return;
    const file = await fs.open(choice.filePaths[0], 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw Error('format');
      let data;
      try { data = JSON.parse(await file.readFile('utf8')); } catch { throw Error('format'); }
      openArchive().importArchive(data);
    } finally { await file.close(); }
    return;
  }
  const choice = await dialog.showSaveDialog(win, {defaultPath: 'WeAL-messages.json', filters});
  if (!choice.canceled) {
    const rows = openArchive().db.prepare('SELECT chat,at,kind,body FROM archive ORDER BY at').all();
    await fs.writeFile(choice.filePath, JSON.stringify({format: 'alwe-messages-v1', rows}, null, 2), {mode: 0o600});
  }
}
module.exports = {chooseArchive};
