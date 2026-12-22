// macOS notifications for when Herdr isn't the active window. Herdr itself only
// draws toasts inside its window, so nobody sees them from another app.

const quote = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
// terminal-notifier reads a leading "[" or "-" as something other than text.
const plain = (s) => String(s).replace(/^(?=[[\-])/, "\u200b");

/** The shell command a click runs: the toast's own action, then Herdr to the front. */
export function clickCommand(action) {
  const front = "/usr/bin/open -b dev.herdr.app";
  if (!action?.name) return front;
  const args = quote(JSON.stringify(action.args ?? {}));
  return `"$HOME/.local/bin/herdr-app" do ${quote(action.name)} ${args}; ${front}`;
}

/** The commands to try in order: without terminal-notifier, a click can't go to the agent. */
export function nativeCommands(p) {
  const title = p.title || "Herdr", body = p.body || "";
  const group = `herdr-${p.action ? JSON.stringify(p.action) : title}`;
  return [
    ["terminal-notifier", ["-title", plain(body ? title : "Herdr"), "-message", plain(body || title),
      "-group", group, "-execute", clickCommand(p.action)]],
    ["osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)",
      "-e", "end run", "--", body ? title : "Herdr", body || title]],
  ];
}

export async function sendNative(p, exec) {
  let failure;
  for (const [cmd, args] of nativeCommands(p)) {
    try {
      const r = await exec(cmd, args, { timeout: 10000 });
      if (!r.code) return;
      failure = r.stderr;
    } catch (e) { failure = e; }
  }
  console.log("daily-toast: no macOS notification:", String(failure));
}
