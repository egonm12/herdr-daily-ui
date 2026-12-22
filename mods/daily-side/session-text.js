// What tab names read from a pi session, and how they ask the model.
// Mods cannot import from each other, so this repeats the small parts of
// daily-session's transcript.js and summary.js (askModel) it needs. Keep the
// model choice the same as there.

import { appHome, exec } from "herdr";

const messageText = message => {
  const c = message?.content;
  if (typeof c === "string") return c.trim();
  return (Array.isArray(c) ? c : []).filter(part => part?.type === "text").map(part => part.text ?? "").join("\n").trim();
};

// The active path of a transcript: follow parentId back from the newest message.
function activeMessages(raw) {
  const entries = raw.split("\n").filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const byId = new Map(entries.filter(entry => entry.id).map(entry => [entry.id, entry]));
  let current = [...entries].reverse().find(entry => entry.type === "message");
  const active = [], seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.type === "message") active.push(current);
    current = byId.get(current.parentId);
  }
  return active.reverse();
}

// conversation reads a session file: the person's prompts and the agent's last reply.
export async function conversation(file) {
  const out = await exec("perl", [`${appHome()}/mods/daily-session/slim.pl`, file], { timeout: 20000 });
  if (out.code !== 0) throw new Error("Sessie niet gevonden.");
  const messages = activeMessages(out.stdout ?? "");
  const prompts = messages.filter(entry => entry.message?.role === "user").map(entry => messageText(entry.message))
    .map(text => text.replace(/^<skill name="([^"]+)"[\s\S]*<\/skill>/, "/$1")).filter(Boolean);
  const reply = messages.filter(entry => entry.message?.role === "assistant").map(entry => messageText(entry.message)).filter(Boolean).at(-1) ?? "";
  return { prompts, reply };
}

const usageError = output => /usage limit|rate.?limit|quota|too many requests|billing|exceeded.*usage/i.test(`${output.stderr ?? ""}\n${output.stdout ?? ""}`);

// askModel runs one prompt through Haiku, and through Luna when Haiku's usage runs out.
export async function askModel(prompt) {
  let result = await exec("pi", ["-p", "--no-session", "--no-tools", "--model", "anthropic/claude-haiku-5-5", prompt], { timeout: 60000 });
  if (result.code !== 0 && usageError(result)) {
    result = await exec("pi", ["-p", "--no-session", "--no-tools", "--model", "openai-codex/gpt-6-luna", "--thinking", "low", prompt], { timeout: 60000 });
  }
  if (result.code !== 0) throw new Error((result.stderr || result.stdout || "Het model gaf geen antwoord.").trim());
  return result;
}
