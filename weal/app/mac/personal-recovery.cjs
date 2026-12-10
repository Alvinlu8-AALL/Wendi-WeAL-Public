'use strict';
const path = require('node:path');

// Discovery only. Native code still checks the sealed copy, kernel process
// instance, socket ownership, peer UID and companion code before reconnecting.
function validRecoveryDirectory(value) {
  return typeof value === 'string' && value.length <= 4096 && !value.includes('\0') &&
    path.posix.isAbsolute(value) && path.posix.normalize(value) === value &&
    path.posix.basename(value) === '5A4RE8SF68.com.tencent.xinWeChat';
}
module.exports = {validRecoveryDirectory};
