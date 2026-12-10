import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { packager } from '@electron/packager';

const [dir, out, cache, arch, runtimeVersion, name, id, icon] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const appVersion = manifest.version.split('-')[0];
await packager({
  dir, out, name, arch, platform: 'darwin', electronVersion: runtimeVersion, electronZipDir: cache,
  appBundleId: id, helperBundleId: id + '.helper', icon, appVersion, buildVersion: '1',
  extendInfo: { LSMinimumSystemVersion: '13.0', ...(id === 'org.wendi.public.weal' ? {
    NSAppleEventsUsageDescription: 'WeAL 请求获取微信公开的自动化命令目录。'
  } : {}) },
  asar: false, prune: false, overwrite: false, tmpdir: dirname(out)
});
