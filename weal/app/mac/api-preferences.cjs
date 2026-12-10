'use strict';
const fs = require('node:fs');
const path = require('node:path');

const preferenceName = 'mac-api.json';
const defaultPort = 5043;
const validPort = port => Number.isInteger(port) && port >= 1024 && port <= 65535;

function readApiPreferences(dir) {
  try {
    const stored = JSON.parse(fs.readFileSync(path.join(dir, preferenceName), 'utf8'));
    if (stored?.version !== 1 || !validPort(stored.port) || typeof stored.resume !== 'boolean')
      throw Error('invalid preferences');
    return {port: stored.port, resume: stored.resume, error: null};
  } catch (error) {
    return {port: defaultPort, resume: false, error: error.code === 'ENOENT' ? null : 'apiPreferencesRead'};
  }
}

function saveApiPreferences(dir, port, resume) {
  const file = path.join(dir, preferenceName);
  const temp = file + '.tmp';
  fs.mkdirSync(dir, {recursive: true, mode: 0o700});
  fs.writeFileSync(temp, JSON.stringify({version: 1, port, resume}), {mode: 0o600});
  fs.renameSync(temp, file);
}

module.exports = {readApiPreferences, saveApiPreferences, validPort};
