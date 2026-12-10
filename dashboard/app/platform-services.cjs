'use strict';
const path = require('node:path');
const fs = require('node:fs');

function pythonPath() {
  if (process.platform !== 'darwin') return path.join(__dirname, 'wechat-native/runtime/python.exe');
  return path.join(__dirname, '..', 'python', 'bin', 'python3');
}

function keychain(storage) {
  if (!storage?.isEncryptionAvailable()) throw Error('macOS Keychain unavailable');
  return storage;
}

function writeCredential(file, value, storage) {
  fs.writeFileSync(file, keychain(storage).encryptString(JSON.stringify(value)), {mode: 0o600});
}

function readCredential(file, storage) {
  return JSON.parse(keychain(storage).decryptString(fs.readFileSync(file)));
}
module.exports = {pythonPath, writeCredential, readCredential};
