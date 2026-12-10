import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import test from 'node:test';

const source = await readFile(new URL('../mods/daily-side/profile.js', import.meta.url), 'utf8');
async function model(initial = {}) {
  const state = new Map(Object.entries(initial));
  const all = [
    { id: 'one', folder: '/Users/test/development/private/notes', active: true },
    { id: 'two', folder: '/Users/test/development/privateer', active: false },
    { id: 'three', folder: '/Users/test/.config/herdr-app', active: false },
  ];
  const commands = [];
  const host = { home: () => '/Users/test', shared: k => state.get(k), setShared: (k,v) => state.set(k,v), spaces: () => all, run: (name,args) => commands.push([name,args]) };
  const key = `model${Math.random().toString(36).slice(2)}`;
  globalThis[key] = host;
  const code = source.replace(/import .* from "herdr";/, `const { home, run, setShared, shared, spaces } = globalThis.${key};`);
  const p = await import(`data:text/javascript,${encodeURIComponent(code)}`);
  delete globalThis[key];
  return { p, state, all, commands };
}

test('legacy assignment overrides segment-aware folder rules', async () => {
  const {p,all} = await model({'profile.spaces':{three:'work'}});
  assert.deepEqual(all.map(s=>p.profileOf(s)), ['personal','work','work']);
  const profile = p.addProfile();
  p.updateProfile(profile.id,{rules:['~/development/private/notes','~/.config/herdr-app']});
  assert.deepEqual(all.map(s=>p.profileOf(s)), [profile.id,'work','work']);
  assert.throws(()=>p.updateProfile(profile.id,{rules:['/Users/test/.config/']}), /already assigned/);
});

test('empty profile stays selected without hijacking focus, but explicit native jumps follow', async () => {
  const {p,state,all,commands} = await model({'profile.active':'personal'});
  const profile = p.addProfile();
  p.setProfile(profile.id);
  p.followShownSpace();
  assert.equal(p.activeProfile(),profile.id);
  assert.deepEqual(commands,[]);
  assert.equal(state.get('profile.last').personal,'one');
  all[0].active = false; all[1].active = true;
  p.followShownSpace();
  assert.equal(p.activeProfile(),'work');
  p.setProfile('personal');
  assert.deepEqual(commands.at(-1),['space.select',{id:'one'}]);
  p.followShownSpace();
  assert.equal(p.activeProfile(),'personal');
});

test('deletion requires an explicit destination and keeps spaces open', async () => {
  const {p,all,commands} = await model({'profile.active':'personal'});
  assert.throws(()=>p.deleteProfile('personal'), /Choose where/);
  p.deleteProfile('personal','work');
  assert.equal(p.activeProfile(),'work');
  assert.deepEqual(all.map(s=>p.profileOf(s)), ['work','work','work']);
  assert.deepEqual(commands,[]);
  assert.throws(()=>p.deleteProfile('work'), /at least one/);
});

test('creation belongs to its profile even when the folder matches another', async () => {
  const {p,all} = await model();
  p.assignNewSpace('one','work');
  assert.deepEqual(p.profileAssignment(all[0]),{id:'work',reason:'manual'});
});