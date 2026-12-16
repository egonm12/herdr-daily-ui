import { exec } from "herdr";
import { messageText } from "./transcript.js";

// The model sees every person prompt, numbered so it can mark where
// episodes start, plus the agent's recent replies for where things stand.
const promptFor = entries => {
  const prompts = entries.filter(entry => entry.message?.role === "user").map(entry => messageText(entry.message)).filter(Boolean);
  const numbered = prompts.map((text, i) => `[${i}] ${text.replace(/\s+/g, " ").slice(0, 240)}`).join("\n");
  const recent = entries.filter(entry => entry.message?.role === "assistant" || entry.message?.role === "user").slice(-30)
    .map(entry => `${entry.message.role === "user" ? "Persoon" : "Agent"}: ${messageText(entry.message).slice(0, 800)}`)
    .filter(line => !line.endsWith(": ")).join("\n");
  return [
    "Vat deze sessie van een coding agent samen, in de taal van de eerste prompt.",
    "Geef uitsluitend JSON met: title (max 6 woorden), goal, now, next (elk één korte zin, max 12 woorden),",
    "episodes: array van {title (max 6 woorden, wat er bereikt werd), firstPromptIndex (nummer van de eerste prompt)}, hooguit 6, in volgorde.",
    "", "Prompts van de persoon:", numbered, "", "Recent verloop:", recent,
  ].join("\n");
};

const decode = output => {
  const text = `${output.stdout ?? ""}\n${output.stderr ?? ""}`;
  const start = text.indexOf("{");
  if (start < 0) throw new Error("De samenvatting bevatte geen JSON.");
  const end = text.lastIndexOf("}");
  const value = JSON.parse(text.slice(start, end + 1));
  const asText = v => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v));
  return { title: asText(value.title), goal: asText(value.goal), now: asText(value.now), next: asText(value.next), refs: Array.isArray(value.refs) ? value.refs : [], links: Array.isArray(value.links) ? value.links : [], episodes: Array.isArray(value.episodes) ? value.episodes.filter(item => item && Number.isInteger(item.firstPromptIndex)).map(item => ({ title: String(item.title ?? "Sessie"), firstPromptIndex: item.firstPromptIndex })) : [] };
};

const usageError = output => /usage limit|rate.?limit|quota|too many requests|billing|exceeded.*usage/i.test(`${output.stderr ?? ""}\n${output.stdout ?? ""}`);

export async function generateSummary(entries) {
  const prompt = promptFor(entries);
  let result = await exec("pi", ["-p", "--no-session", "--no-tools", "--model", "anthropic/claude-haiku-5-5", prompt], { timeout: 60000 });
  if (result.code !== 0 && usageError(result)) {
    result = await exec("pi", ["-p", "--no-session", "--no-tools", "--model", "openai-codex/gpt-6-luna", "--thinking", "low", prompt], { timeout: 60000 });
  }
  if (result.code !== 0) throw new Error((result.stderr || result.stdout || "Samenvatten is niet gelukt.").trim());
  return decode(result);
}
