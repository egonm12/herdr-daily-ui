import { strict as assert } from 'node:assert';
import test from 'node:test';
import { extractLinks, extractOutcomes } from '../mods/daily-session/outcomes.js';

const entry = (timestamp, message) => ({ type: 'message', timestamp, message: { role: 'assistant', ...message } });

test('extracts only confirmed successful file changes and marks edits', () => {
  const rows = [
    entry('2025-01-01T10:00:00Z', { nestedCalls: { calls: [
      { id: '1', name: 'write', status: 'ok', arguments: { path: '/work/new.md' } },
      { id: '2', name: 'edit', status: 'ok', arguments: { file_path: '/work/readme.md' } },
      { id: '3', name: 'write', status: 'error', arguments: { path: '/work/nope' } },
    ] } }),
  ];
  assert.deepEqual(extractLinks(rows, '/work', '/Users/me').map(({ path, edited }) => [path, edited]), [
    ['/work/new.md', true], ['/work/readme.md', true],
  ]);
});

test('extracts safe links and successful workspace mutations, deduplicated', () => {
  const rows = [
    entry('2025-01-01T10:00:00Z', { content: [{ type: 'text', text: 'See https://docs.google.com/document/d/abc/edit and https://evil.test/x' }], nestedCalls: { calls: [
      { id: '4', name: 'google_docs_update_document', status: 'ok', arguments: { document_id: 'abc', title: 'Plan' } },
    ] } }),
    entry('2025-01-01T11:00:00Z', { content: [{ type: 'text', text: 'Again https://docs.google.com/document/d/abc/edit' }] }),
  ];
  const results = extractLinks(rows, '/work', '/Users/me');
  assert.equal(results.length, 1);
  assert.equal(results[0].name, 'Plan');
  assert.equal(results[0].timestamp, rows[0].timestamp);
  assert.equal(results[0].kind, 'workspace');
  assert.equal(results[0].edited, true);
  assert.equal(results.filter(item => item.url === 'https://docs.google.com/document/d/abc/edit').length, 1);
  assert.equal(results.every(item => !item.url || ['http:', 'https:'].includes(new URL(item.url).protocol)), true);
});

test('does not change existing outcomes output', () => {
  const rows = [entry('2025-01-01T10:00:00Z', { content: [{ type: 'toolCall', name: 'write', arguments: { path: '/work/a.txt' } }] })];
  assert.deepEqual(extractOutcomes(rows, '/work', '/Users/me'), [{ kind: 'file', label: 'Geschreven:', name: 'a.txt', folder: '', timestamp: rows[0].timestamp }]);
});
