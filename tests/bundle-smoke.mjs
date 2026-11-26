import vm from 'node:vm';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
const storage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const context = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  WebSocket: class { constructor() { throw new Error('Bundle smoke must not open a network connection'); } },
  localStorage: storage, sessionStorage: storage,
  navigator: { userAgent: 'Mozilla/5.0', appVersion: 'test' }, location: { protocol: 'https:' },
};
vm.runInNewContext(fs.readFileSync(new URL(`../dist/juggleim-min-${version}.js`, import.meta.url), 'utf8'), context);
assert.equal(typeof context.JuggleIM.init, 'function');
console.log(`UMD bundle ${version}: exports passed (no network)`);
