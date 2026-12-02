const fs = require('node:fs');
const path = require('node:path');
function parseState(payload) {
  if (typeof payload !== 'string' || Buffer.byteLength(payload) > 2000000) throw new Error('配置数据过大或格式不正确');
  const object = JSON.parse(payload);
  if (!object || typeof object.config !== 'object' || !object.config || !Array.isArray(object.history)) throw new Error('配置数据格式不正确');
  if(typeof object.config.role==='string'&&object.config.role.length>200000)throw new Error('提示词不能超过200,000字符');
  return object;
}
function createStorage(dataDir, seedPath) {
  const statePath = path.join(dataDir, 'state.json');
  return {
    dataDir,
    load() {
      if (fs.existsSync(statePath)) {
        const data = fs.readFileSync(statePath, 'utf8');
        parseState(data);
        return data;
      }
      const seed = fs.readFileSync(seedPath, 'utf8');
      parseState(seed);
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(statePath, seed, { encoding: 'utf8', flag: 'wx' });
      return seed;
    },
    save(payload) {
      parseState(payload);
      fs.mkdirSync(dataDir, { recursive: true });
      if (fs.existsSync(statePath)) fs.copyFileSync(statePath, path.join(dataDir, 'state.previous.json'));
      const temporary = statePath + '.writing';
      fs.writeFileSync(temporary, payload, 'utf8');
      fs.renameSync(temporary, statePath);
      return true;
    }
  };
}
module.exports = { createStorage, parseState };
