// Tab names: names each agent tab after what its session is about, with Haiku
// (Luna when Haiku's usage runs out), and renames it when the conversation
// moves to another topic or the tab goes to another session (/new, /resume). A name the person typed is never touched; clearing
// it (rename to "") hands the tab back. The rules are in ./tab-names-rules.js.
//
// /rename in pi (~/.pi/agent/extensions/herdr-rename.ts) asks for a name now,
// through the terminal's `herdr.rename` label. That also unlocks a typed name.
//
// Runs in the profile-controller copy only. It reads pi transcripts (the
// terminal's `pi.session` label, see ./session-text.js), so only pi
// agents on this computer get names.

import { agents, exec, home, notify, readTextFile, run, spaces, terminals } from "herdr";
import { askModel, conversation } from "./session-text.js";
import { adopt, decode, due, follow, promptFor, remember, request, settle, topicWords } from "./tab-names-rules.js";

const KEY = "daily-side.tab-names.v1";
const GONE = "daily-side.tab-names.gone.v1";
const OLD = `${home()}/Library/Application Support/herdr-auto-title/manual-names.json.desktop`;

const sessionPath = value => value?.startsWith("/") ? value : value ? `${home()}/${value}` : null;

export class TabNames {
  constructor() {
    this.memory = this.load(KEY, {});
    this.gone = this.load(GONE, []); // names we gave to tabs that closed
    this.seen = new Map(); // tab id -> the agent `since` it was last read at
    this.busy = false;
    this.asked = new Map(); // terminal -> the /rename label already handled
    this.old = null;
  }

  load(key, empty) {
    try { return JSON.parse(localStorage.getItem(key)) ?? empty; } catch { return empty; }
  }

  save() {
    localStorage.setItem(KEY, JSON.stringify(this.memory));
    localStorage.setItem(GONE, JSON.stringify(this.gone));
  }

  // Auto Title's lists, read once, so its names count as ours and its locks stay locks.
  async readOld() {
    if (this.old) return this.old;
    try {
      const value = JSON.parse(await readTextFile(OLD));
      this.old = { owned: value.owned_tabs ?? {}, locked: value.locked_tabs ?? {} };
    } catch { this.old = { owned: {}, locked: {} }; }
    return this.old;
  }

  // tick looks at every local tab and names at most one per call.
  tick(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async () => {
      try { await this.step(); } finally { this.busy = false; }
    });
  }

  // requests answers /rename; a cheap look, so it can run often.
  requests(cx) {
    if (this.busy) return;
    const terminal = terminals().find(t => {
      const label = t.labels?.["herdr.rename"];
      return label && !t.address.includes("/") && this.asked.get(t.address) !== label;
    });
    if (!terminal) return;
    this.busy = true;
    cx.spawn(async () => {
      try { await this.answer(terminal); }
      catch (error) { notify({ title: "Tab hernoemen lukte niet", body: String(error?.message ?? error).slice(0, 200), level: "error" }); }
      finally { this.busy = false; }
    });
  }

  async answer(terminal) {
    const label = terminal.labels["herdr.rename"], asked = request(label);
    this.asked.set(terminal.address, label);
    await exec("hc", ["label", terminal.address, "herdr.rename="], { timeout: 3000 }).catch(() => {});
    if (!asked) return;
    const id = agents().find(a => a.address === terminal.address)?.tab;
    const space = spaces().find(s => s.tabs.some(t => t.id === id));
    const tab = space?.tabs.find(t => t.id === id);
    if (!tab) throw new Error("Deze agent staat niet in een tab.");
    if (asked.name) {
      this.memory[id] = { name: asked.name, prompts: 0, locked: true };
      run("tab.rename", { id, name: asked.name });
      this.save();
      return;
    }
    const file = terminal.labels["pi.session"];
    const talk = file ? await conversation(sessionPath(file)).catch(() => null) : null;
    if (!talk?.prompts.length) throw new Error("Deze sessie heeft nog geen prompts.");
    const old = await this.readOld();
    const memory = settle(this.memory[id] ?? adopt(tab, old.owned, old.locked, this.gone), tab);
    this.memory[id] = memory;
    const error = await this.name(tab, space, memory, talk, "asked", file);
    this.save();
    if (error) throw error;
  }

  async step() {
    const old = await this.readOld();
    const live = new Set();
    const byAddress = new Map(terminals().map(t => [t.address, t]));
    const all = agents();
    let changed = false;

    for (const space of spaces()) {
      if (space.machine) continue;
      for (const tab of space.tabs) {
        live.add(tab.id);
        const before = this.memory[tab.id] ?? adopt(tab, old.owned, old.locked, this.gone);
        let memory = settle(before, tab);
        if (memory !== this.memory[tab.id]) { this.memory[tab.id] = memory; changed = true; }
        if (memory.locked) continue;

        // The tab's agent with a pi session that changed last.
        const session = a => byAddress.get(a.address)?.labels?.["pi.session"];
        const here = all.filter(a => a.tab === tab.id && session(a));
        const agent = [...here].sort((a, b) => (b.since ?? 0) - (a.since ?? 0))[0];
        if (!agent) continue;
        const file = session(agent);
        const stamp = `${file}:${agent.address}:${agent.since}:${agent.status === "working"}`;
        if (this.seen.get(tab.id) === stamp) continue;

        let talk;
        try { talk = await conversation(sessionPath(file)); }
        catch { this.seen.set(tab.id, stamp); continue; }
        const followed = follow(memory, file, here.map(session), talk.prompts.length);
        if (followed !== memory) { this.memory[tab.id] = memory = followed; changed = true; }
        const kind = due(memory, talk.prompts, agent.status === "working");
        if (!kind) { this.seen.set(tab.id, stamp); continue; }

        await this.name(tab, space, memory, talk, kind, file);
        this.seen.set(tab.id, stamp);
        changed = true;
        break; // one model call per tick
      }
    }

    for (const id of Object.keys(this.memory)) if (!live.has(id)) { this.gone = remember(this.gone, this.memory[id]); delete this.memory[id]; changed = true; }
    if (changed) this.save();
  }

  // name asks the model and renames the tab; returns the error when that failed.
  async name(tab, space, memory, talk, kind, session) {
    const forced = kind === "asked";
    const current = forced ? (tab.named ? tab.name : "") : kind === "recheck" ? memory.name : "";
    try {
      const out = await askModel(promptFor({ prompts: talk.prompts, reply: talk.reply, current, project: space.name, forced }));
      const { title } = decode(`${out.stdout ?? ""}`);
      // The person may have renamed it while the model thought.
      const now = spaces().flatMap(s => s.tabs).find(t => t.id === tab.id);
      if (!now || settle(memory, now) !== memory) return;
      const next = { name: title || memory.name, prompts: talk.prompts.length, session };
      next.words = topicWords(next.name, talk.prompts);
      if (!next.name) { this.memory[tab.id] = { ...memory, failedAt: Date.now() }; return new Error("Het model gaf geen naam."); }
      this.memory[tab.id] = next;
      if (next.name !== now.name) run("tab.rename", { id: tab.id, name: next.name });
    } catch (error) {
      console.log(`tab-names: ${tab.id}: ${String(error?.message ?? error).slice(0, 200)}`);
      this.memory[tab.id] = { ...memory, failedAt: Date.now() };
      return error;
    }
  }
}
