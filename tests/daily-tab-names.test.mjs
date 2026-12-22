import { strict as assert } from 'node:assert';
import test from 'node:test';
import { adopt, settle, due, clean, decode, follow, remember, request, promptFor, RECHECK, RETRY_MS } from '../mods/daily-side/tab-names-rules.js';

const tab = (name, named = true, id = 'tb1') => ({ id, name, named });

test('a new unnamed tab is ours, a typed name is the person\'s', () => {
  assert.deepEqual(adopt(tab('2', false)), { name: '', prompts: 0 });
  assert.equal(adopt(tab('Release notes')).locked, true);
});

test('Auto Title names are taken over, its locks stay locks', () => {
  assert.equal(adopt(tab('3 · Mail')).legacy, true);
  assert.equal(adopt(tab('Mail'), { tb1: 'Mail' }).legacy, true);
  assert.equal(adopt(tab('3 · Mail'), {}, { tb1: '3 · Mail' }).locked, true);
});

test('renaming by hand locks, clearing the name hands it back', () => {
  const ours = { name: 'Login bug', prompts: 2 };
  assert.equal(settle(ours, tab('Login bug')), ours);
  assert.equal(settle(ours, tab('Mine')).locked, true);
  assert.deepEqual(settle({ name: 'Mine', prompts: 0, locked: true }, tab('1', false)), { name: '', prompts: 0 });
});

const said = n => Array(n).fill('mail');

test('names after the first prompt, rechecks between turns', () => {
  assert.equal(due({ name: '', prompts: 0 }, said(0), true), null);
  assert.equal(due({ name: '', prompts: 0 }, said(1), true), 'first');
  assert.equal(due({ name: '3 · Mail', prompts: 0, legacy: true }, said(5), false), 'first');
  assert.equal(due({ name: 'Mail', prompts: 3 }, said(3 + RECHECK - 1), false), null);
  assert.equal(due({ name: 'Mail', prompts: 3 }, said(3 + RECHECK), true), null);
  assert.equal(due({ name: 'Mail', prompts: 3 }, said(3 + RECHECK), false), 'recheck');
  assert.equal(due({ name: 'Mail', prompts: 0, locked: true }, said(9), false), null);
  assert.equal(due({ name: '', prompts: 0, failedAt: 1000 }, said(1), false, 1000 + RETRY_MS - 1), null);
});

test('model titles become short tab names', () => {
  assert.equal(clean('"login bug."'), 'Login bug');
  assert.ok(clean('a very long title that goes on and on and on forever').length <= 32);
  assert.deepEqual(decode('ok\n{"title": "tab namen", "changed": true}'), { title: 'Tab namen', changed: true });
  assert.throws(() => decode('nothing'));
});

test('the prompt carries the current name and the project', () => {
  const text = promptFor({ prompts: ['a', 'b'], reply: 'done', current: 'Mail', project: 'Vault' });
  assert.match(text, /"Mail"/);
  assert.match(text, /Vault/);
  assert.match(text, /\[2\] b/);
});

test('another session in the tab names it again', () => {
  const ours = { name: 'Vaillant API-quotum', prompts: 49, session: 'a' };
  const list = Array(8).fill('lampen');
  const moved = follow(ours, 'b', ['b'], 8);
  assert.equal(moved.name, ours.name);
  assert.equal(due(moved, list, true), 'first');
  // A memory from before sessions were kept: fewer prompts gives it away.
  assert.equal(due(follow({ name: 'Mail', prompts: 49 }, 'b', ['b'], 8), list, false), 'first');
  assert.equal(follow({ name: 'Mail', prompts: 3 }, 'b', ['b'], 4).session, 'b');
  // Another pane's agent, an empty new session and a typed name change nothing.
  assert.equal(follow(ours, 'b', ['a', 'b'], 8), ours);
  assert.equal(follow(ours, 'b', ['b'], 0), ours);
  const typed = { ...ours, locked: true };
  assert.equal(follow(typed, 'b', ['b'], 8), typed);
  // Going back within the session counts on from there.
  assert.equal(follow(ours, 'a', ['a'], 8).prompts, 8);
});

test('a reopened tab keeps its automatic name unlocked', () => {
  const gone = remember(remember([], { name: 'Mail', prompts: 3, session: 'a' }), { name: 'Mine', prompts: 0, locked: true });
  assert.equal(gone.length, 1);
  assert.equal(adopt(tab('Mail', true, 'tb2'), {}, {}, gone).locked, undefined);
  assert.equal(adopt(tab('Mine', true, 'tb3'), {}, {}, gone).locked, true);
});

test('/rename asks for a new name, or gives one', () => {
  assert.equal(request(undefined), null);
  assert.deepEqual(request('1797886142000:'), { name: '' });
  assert.deepEqual(request('1797886142000:Fix: login'), { name: 'Fix: login' });
  const text = promptFor({ prompts: ['a'], reply: '', current: 'Mail', project: 'Vault', forced: true });
  assert.match(text, /"Mail" niet goed/);
  assert.doesNotMatch(text, /Houd die/);
});
