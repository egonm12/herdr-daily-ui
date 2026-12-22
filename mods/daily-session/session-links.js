import { messageText } from './transcript.js';

const types = [ ['document', 'Google Docs', 'document_id', /doc/], ['forms', 'Google Forms', 'form_id', /form/], ['spreadsheets', 'Google Sheets', 'spreadsheet_id', /sheet/], ['presentation', 'Google Slides', 'presentation_id', /presentation|slide/] ];
const canonical = (type, id) => `https://docs.google.com/${type}/d/${id}/edit`;

function web(value) {
  let uri;
  try { uri = new URL(value); } catch { return; }
  if (!['http:', 'https:'].includes(uri.protocol) || uri.username || uri.password) return;
  const path = uri.pathname.replace(/\/$/, '');
  const google = uri.hostname === 'docs.google.com' && path.match(/^\/(document|forms|spreadsheets|presentation)\/d\/([\w-]+)(?:\/|$)/);
  if (google) {
    const detail = types.find(([type]) => type === google[1])[1];
    return { url: canonical(google[1], google[2]), kind: 'workspace', detail, name: `${detail} · ${google[2].slice(0, 8)}` };
  }
  const pr = uri.hostname === 'github.com' && path.match(/^\/[^/]+\/([^/]+)\/pull\/(\d+)(?:\/|$)/);
  const jira = path.match(/^\/browse\/([A-Z][A-Z0-9]+-\d+)$/);
  if (pr) return { url: `${uri.origin}${path.split('/').slice(0, 5).join('/')}`, kind: 'reference', name: `${pr[1]} #${pr[2]}`, detail: 'GitHub' };
  if (jira) return { url: `${uri.origin}${path}`, kind: 'reference', name: jira[1], detail: 'Jira' };
}

export function extractLinks(entries, cwd, home) {
  const items = new Map(), pending = new Map();
  function record(item, edited, timestamp, title) {
    if (!item) return;
    const key = item.url ?? item.path, old = items.get(key);
    const events = old?.events ?? [];
    if (!events.some(event => event.timestamp === timestamp && event.edited === edited)) events.push({ edited, timestamp });
    const replaceTime = !old || (edited && !old.edited) || (edited === old.edited && Date.parse(timestamp) >= Date.parse(old.timestamp));
    items.set(key, { ...item, name: title || old?.name || item.name, edited: edited || !!old?.edited, timestamp: replaceTime ? timestamp : old.timestamp, events });
  }
  function call(name, args, timestamp, result = '') {
    if (/^(write|edit|read)$/.test(name)) {
      let path = args.path ?? args.file_path ?? args.filePath;
      if (typeof path !== 'string' || !path || /[\x00-\x1f]/.test(path)) return;
      if (path.startsWith('~/')) path = home + path.slice(1);
      if (!path.startsWith('/')) {
        if (!cwd?.startsWith('/')) return;
        path = `${cwd}/${path}`;
      }
      const parts = [];
      for (const part of path.split('/')) if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
      path = '/' + parts.join('/');
      if (/^\/(?:private\/)?(?:tmp|var\/folders)(?:\/|$)/.test(path) || /\/(?:\.pi\/agent|\.config\/herdr-app\/data)\//.test(path)) return;
      const folder = path.slice(0, path.lastIndexOf('/')) || '/';
      record({ kind: 'file', path, name: parts.at(-1), detail: home && folder.startsWith(home + '/') ? '~' + folder.slice(home.length) : folder }, name !== 'read', timestamp);
      return;
    }
    const op = name.replace(/^mcp__google_workspace__/, '');
    if (op === name && !/^google_docs_/.test(op)) return;
    const type = types.find(([, , , match]) => match.test(op));
    if (!type) return;
    const [kind, , key] = type;
    const edited = /(?:^|_)(?:create|update|modify|append|insert|replace|write)(?:_|$)/.test(op);
    const id = args[key] ?? args[key.replace(/_id$/, 'Id')] ?? result.match(new RegExp(`"(?:${key}|${key.replace(/_id$/, 'Id')})"\\s*:\\s*"([\\w-]+)"`))?.[1];
    const title = args.title ?? result.match(/"title"\s*:\s*"([^"\n]+)"/)?.[1];
    if (typeof id === 'string' && /^[\w-]+$/.test(id)) record(web(canonical(kind, id)), edited, timestamp, title);
  }
  for (const { message, timestamp } of entries ?? []) {
    if (!message) continue;
    const text = messageText(message);
    if (['user', 'assistant'].includes(message.role)) {
      for (const match of text.matchAll(/https?:\/\/[^\s)\]>`"'*|]+/g)) record(web(match[0].replace(/[.,;:!?]+$/, '')), false, timestamp);
      if (message.role === 'assistant' && Array.isArray(message.content)) {
        for (const block of message.content) if (block?.type === 'toolCall' && block.id) pending.set(block.id, block);
      }
    }
    if (message.role === 'toolResult') {
      const block = pending.get(message.toolCallId);
      if (block && message.isError === false) call(block.name, block.arguments ?? {}, timestamp, text);
      pending.delete(message.toolCallId);
    }
    for (const nested of message.nestedCalls?.calls ?? []) {
      if (nested.status === 'ok') call(nested.name, nested.arguments ?? {}, timestamp);
    }
  }
  return [...items.values()].sort((a, b) => Number(b.edited) - Number(a.edited) || Date.parse(b.timestamp) - Date.parse(a.timestamp));
}
