import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const slim = fileURLToPath(new URL('../mods/daily-session/slim.pl', import.meta.url));

test('slim transcript preserves link identities and nested tool success without request bodies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-session-'));
  try {
    const path = join(dir, 'session.jsonl');
    const name = 'mcp__google_workspace__batch_update_form';
    const args = { form_id: 'form-example', operations: ['omit me'] };
    const nested = { id: 'tool/1', name, status: 'ok', arguments: args };
    const messages = [
      { role: 'assistant', content: [{ type: 'toolCall', id: 'tool', name, arguments: args }] },
      { role: 'toolResult', toolCallId: 'tool', toolName: 'codemode', isError: false, content: [], nestedCalls: { calls: [nested], complete: true } },
    ];
    writeFileSync(path, messages.map(message => JSON.stringify({ type: 'message', message })).join('\n') + '\n');
    const result = spawnSync('perl', [slim, path], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const [call, response, offset] = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(call.message.content[0], { type: 'toolCall', id: 'tool', name, arguments: { form_id: 'form-example' } });
    assert.deepEqual(response.message.nestedCalls, { calls: [{ ...nested, arguments: { form_id: 'form-example' } }], complete: true });
    assert.equal(response.message.isError, false);
    assert.equal(offset.type, '__offset');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
