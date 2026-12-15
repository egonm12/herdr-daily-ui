import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import test from 'node:test';

const layout = JSON.parse(await readFile(new URL('../layouts/daily.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../mods/daily-side/flags.js', import.meta.url), 'utf8');
async function flags(options) {
  const key = `flags${Math.random().toString(36).slice(2)}`;
  globalThis[key] = () => options;
  const code = source.replace(/import .* from "herdr";/, `const layoutOptions = globalThis.${key};`);
  const m = await import(`data:text/javascript,${encodeURIComponent(code)}`);
  delete globalThis[key];
  return m;
}

test('every flag is a layout switch that ships off', async () => {
  const { FLAGS } = await flags({});
  const declared = Object.keys(layout.options).filter(k => k.startsWith('flag_')).map(k => k.slice(5));
  assert.deepEqual(declared.sort(), Object.keys(FLAGS).sort());
  for (const id of declared) {
    const o = layout.options[`flag_${id}`];
    assert.equal(o.kind, 'switch', id);
    assert.equal(o.default, false, id);
  }
});

test('flag() is on only when its option is true', async () => {
  assert.equal((await flags({})).flag('inbox'), false);
  assert.equal((await flags({ flag_inbox: true })).flag('inbox'), true);
  assert.equal((await flags({ flag_inbox: 'yes' })).flag('inbox'), false);
  assert.equal((await flags({ flag_nope: true })).flag('nope'), false);
});
