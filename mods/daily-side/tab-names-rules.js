// Tab names: when a tab gets a name from the model, and when the person's
// own name wins. No herdr imports, so tests can load it as is.
//
// A tab's memory: { name, prompts, session?, words?, locked?, failedAt? }
//   words    the topic's words when it was named: new prompts are compared with them
//   name     the name this mod gave it last
//   prompts  how many person prompts the session had at that moment
//   session  the session file it was named from: prompts only counts within it
//   moved    the tab went to another session since: name it again
//   locked   the person named it: never touch it again until they clear the name

// RECHECK is how many new prompts make the model look again at the topic.
export const RECHECK = 2;
// BACKSTOP is how many new prompts make the model look again even without drift.
export const BACKSTOP = 12;
// DRIFT: below this share of known words, the new prompts look like another topic.
export const DRIFT = 0.25;

const STOP = new Set("deze wordt worden zijn hebben heeft niet maar want omdat ook nog even gewoon wel kunnen moet zou zouden wat waar wanneer hoe die dat dit met voor naar over door van een het als dan bij jij jouw mijn ons onze graag doen kun kan wil this that with from have what when where which there their they them then than into your about would could should just also make sure please".split(" "));

// words is the set of meaningful words in some text: what a topic is made of.
export function words(text) {
  return new Set(String(text ?? "").toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter(w => w.length >= 4 && !STOP.has(w)));
}

// topicWords is what a name was based on: the name and the prompts it came from.
export function topicWords(name, prompts) {
  return [...words([name, ...prompts.slice(-6)].join(" "))].slice(0, 80);
}

// drifted says whether the new prompts share too few words with the known topic.
export function drifted(known, fresh) {
  const seen = new Set(known), next = [...words(fresh.join(" "))];
  if (next.length < 4) return false;
  return next.filter(w => seen.has(w)).length / next.length < DRIFT;
}
// RETRY_MS is how long a tab waits after a failed model call.
export const RETRY_MS = 10 * 60 * 1000;
export const MAX_LENGTH = 32;

// Auto Title (the old service) prefixed its names with the tab's place: "3 · Mail".
const OLD_AUTO = /^\d+ · /;

// adopt decides what a tab this mod has never seen is: ours to name, or the
// person's. oldOwned/oldLocked are Auto Title's lists, when it left them;
// gone are our names of closed tabs (see remember).
export function adopt(tab, oldOwned = {}, oldLocked = {}, gone = []) {
  if (!tab.named) return { name: "", prompts: 0 };
  const back = gone.find(m => m.name === tab.name);
  if (back) return back;
  if (tab.id in oldLocked) return { name: tab.name, prompts: 0, locked: true };
  if (tab.id in oldOwned || OLD_AUTO.test(tab.name)) return { name: tab.name, prompts: 0, legacy: true };
  return { name: tab.name, prompts: 0, locked: true };
}

// settle brings a memory up to date with the tab as it is now: a cleared
// name hands the tab back, a name the person typed locks it.
export function settle(memory, tab) {
  if (!tab.named) return memory.locked || memory.name ? { name: "", prompts: 0 } : memory;
  if (memory.locked) return memory;
  if (tab.name !== memory.name) return { name: tab.name, prompts: memory.prompts, locked: true };
  return memory;
}

// follow keeps the memory on the session the tab shows now. After /new or
// /resume the old prompt count means nothing, so the tab is named afresh; its
// old name stays until then. `open` are the sessions of all the tab's agents:
// while the named one is still among them, another pane is no new session.
export function follow(memory, session, open, prompts) {
  if (memory.locked || !memory.name || memory.legacy || prompts < 1) return memory;
  if (memory.session ? memory.session !== session && !open.includes(memory.session) : prompts < memory.prompts)
    return { name: memory.name, prompts: 0, session, moved: true };
  if (!memory.session) return { ...memory, session };
  // Went back to an earlier point in the same session: count on from there.
  if (memory.session === session && prompts < memory.prompts) return { ...memory, prompts, words: undefined };
  return memory;
}

// remember keeps the names we gave to tabs that closed, newest first, so a
// reopened tab (a new id with the old name) stays ours instead of locking.
export const MAX_GONE = 60;
export function remember(gone, memory) {
  if (memory.locked || !memory.name) return gone;
  return [memory, ...gone.filter(m => m.name !== memory.name)].slice(0, MAX_GONE);
}

// due says whether to ask the model now: "first" (no name of ours yet),
// "recheck" (enough new prompts and the agent is between turns), or null.
export function due(memory, list, working, now = Date.now()) {
  const prompts = list.length;
  if (memory.locked || prompts < 1) return null;
  if (memory.failedAt && now - memory.failedAt < RETRY_MS) return null;
  if (!memory.name || memory.legacy || memory.moved) return "first";
  const fresh = prompts - memory.prompts;
  if (working || fresh < RECHECK) return null;
  // Without words (an older memory) or after many prompts, ask anyway; else only on drift.
  if (!memory.words || fresh >= BACKSTOP || drifted(memory.words, list.slice(memory.prompts))) return "recheck";
  return null;
}

// request reads a /rename label, "<time>:<name>": the name the person gave,
// or "" to have the model name the tab now. null when there is none.
export function request(label) {
  const match = /^\d+:([\s\S]*)$/.exec(label ?? "");
  return match ? { name: match[1].trim() } : null;
}

// clean turns the model's title into a tab name, or "" when it is unusable.
export function clean(title) {
  let text = String(title ?? "").replace(/[\r\n]+/g, " ").replace(/^["'`“”‘’\s]+|["'`“”‘’.\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const question = text.endsWith("?");
  if (text.length > MAX_LENGTH) {
    text = text.slice(0, MAX_LENGTH - (question ? 1 : 0)).replace(/\s+\S*$/, "") || text.slice(0, MAX_LENGTH - 1);
    if (question) text = text.replace(/[?\s]+$/, "") + "?";
  }
  return text[0].toLocaleUpperCase() + text.slice(1);
}

// promptFor is what the model reads: every person prompt (the recent ones in
// full), the agent's last reply, the name the tab has and the project name,
// which the sidebar already shows.
export function promptFor({ prompts, reply, current, project, forced = false }) {
  const last = prompts.length - 3;
  const lines = prompts.map((text, i) => `[${i + 1}] ${text.replace(/\s+/g, " ").slice(0, i >= last ? 600 : 160)}`);
  return [
    "Je geeft een tabblad in een terminal-app een naam. In het tabblad praat een persoon met een coding agent.",
    "Regels voor de naam:",
    "- 1 tot 4 woorden, hooguit 28 tekens, sentence case, geen punt, aanhalingstekens of emoji.",
    "- In de taal van het gesprek.",
    "- Noem het onderwerp waar het gesprek nu over gaat (het ding, de feature, de bug, de vraag), niet de handeling: geen \"Hulp bij\", \"Vraag over\", \"Fix voor\".",
    "- Heeft het gesprek geen doel maar alleen een vraag, gebruik dan de vraag zelf als naam, kort en met vraagteken (bijvoorbeeld \"Hoe vaak checkt tab-titel?\"). Het vraagteken mag dan wel.",
    project ? `- Herhaal de projectnaam (${project}) niet: die staat al naast het tabblad.` : "",
    forced && current
      ? `- De persoon vindt de huidige naam "${current}" niet goed en vraagt om een nieuwe. Kies een andere naam, die past bij waar het gesprek nu over gaat.`
      : current
      ? `- De huidige naam is "${current}". Houd die als het gesprek nog over hetzelfde gaat. Kies alleen een nieuwe naam als het gesprek duidelijk naar een ander onderwerp is overgestapt.`
      : "- Het tabblad heeft nog geen naam.",
    "",
    'Geef uitsluitend JSON: {"title": "...", "changed": true of false}',
    "",
    "Prompts van de persoon, oudste eerst:",
    ...lines,
    reply ? `\nLaatste antwoord van de agent:\n${reply.replace(/\s+/g, " ").slice(0, 600)}` : "",
  ].filter(line => line !== "").join("\n");
}

// decode reads the model's answer: { title, changed } or throws.
export function decode(text) {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Geen JSON in het antwoord.");
  const value = JSON.parse(text.slice(start, end + 1));
  return { title: clean(value.title), changed: value.changed === true };
}
