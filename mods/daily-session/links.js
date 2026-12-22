// Opening a Links row. Only two destinations: an http(s) URL in the default
// browser, or a local file in the editor beside the agent (text) or the
// default app. Commands run with an argv, never through a shell.
import { exec, home, focused, panes, run, setShared } from "herdr";

const EDITOR = "file-editor";
const TEXT = /\.(md|markdown|txt|json|jsonl|ya?ml|toml|js|mjs|ts|tsx|jsx|css|html|sh|py|rb|rs|go|ex|exs|sql|csv|log|conf)$/i;

export const linkKey = link => `${link.kind}:${link.url ?? link.path ?? link.name}`;
export const isLocalLink = link => link.kind === "file" && !!link.path;
// A shortened path ("…/a/b/c") can't be resolved to a real file.
export const canOpen = link => !!safeHttp(link.url) || (isLocalLink(link) && !link.path.startsWith("…"));
export const destination = link => (!isLocalLink(link) ? "browser" : TEXT.test(link.name) ? "editor" : "standaardapp");

export function safeHttp(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch { return null; }
}

export function fullPath(link, cwd) {
  const path = String(link.path ?? "");
  if (path.startsWith("~/")) return `${home()}${path.slice(1)}`;
  if (path.startsWith("/")) return path;
  if (path.startsWith("…") || !cwd) return null;
  return `${cwd.replace(/\/+$/, "")}/${path}`;
}

// Resolves with "ok", "gone" (file no longer there) or "unsupported".
export async function openLink(link, { cwd, reveal = false } = {}) {
  const url = safeHttp(link.url);
  if (url) { await exec("open", [url]); return "ok"; }
  if (!isLocalLink(link)) return "unsupported";
  const path = fullPath(link, cwd);
  if (!path) return "unsupported";
  const check = await exec("test", ["-f", path], { timeout: 5000 });
  if (check.code !== 0) return "gone";
  if (reveal) { await exec("open", ["-R", path]); return "ok"; }
  const here = focused();
  const tabPanes = here?.tab ? panes().filter(p => p.tab === here.tab) : [];
  const editor = tabPanes.find(p => p.mod === EDITOR);
  const beside = tabPanes.find(p => p.pane === here?.pane) ?? tabPanes[0];
  if (TEXT.test(path) && (editor || beside)) {
    setShared(`${EDITOR}.open`, { tab: here.tab, path, on: null, at: Date.now(), select: null });
    if (editor) run("pane.focus", { pane: editor.pane });
    else run("pane.split", { pane: beside.pane, direction: "right", mod: EDITOR, props: { tab: here.tab } });
    return "ok";
  }
  await exec("open", [path]);
  return "ok";
}
