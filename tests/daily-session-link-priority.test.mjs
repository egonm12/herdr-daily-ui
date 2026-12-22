import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { quickLinks, searchLinks } from '../mods/daily-session/link-priority.js';

test('Links prioritizes web references and local documents regardless of edit status', () => {
  const item = (name, kind, time, edited = false) => ({ name, kind, edited, timestamp: `2026-12-16T${time}:00Z` });
  const entries = [item('app.ts', 'file', '15:00', true), item('plan.MD', 'file', '14:00', true), item('Google Doc', 'workspace', '10:00'), item('PR #42', 'reference', '11:00')];
  assert.deepEqual(quickLinks(entries).map(link => link.name), ['PR #42', 'Google Doc', 'plan.MD']);
  assert.equal(entries.length, 4);
});

test('search matches names, sources, paths and URLs across the full list', () => {
  const links = [{ name: 'Évaluatie', detail: 'Google Docs' }, { name: 'Plan', path: '/werk/voorstel.md' }, { name: 'Ticket', url: 'https://jira.example/browse/PRJ-4' }];
  assert.deepEqual(searchLinks(links, 'evaluatie GOOGLE'), [links[0]]);
  assert.deepEqual(searchLinks(links, 'werk voorstel'), [links[1]]);
  assert.deepEqual(searchLinks(links, 'prj-4'), [links[2]]);
  assert.deepEqual(searchLinks(links, 'ontbreekt'), []);
});
