import { exec } from "herdr";
import { messageText } from "./transcript.js";

const promptFor = entries => {
  const first = entries.find(entry => entry.type === "message" && entry.message?.role === "user");
  const language = messageText(first?.message);
  const conversation = entries.slice(-50).map(entry => `${entry.message?.role ?? entry.type}: ${messageText(entry.message)}`).join("\n");
  return `Vat deze pi-sessie samen in de taal van de eerste gebruikersprompt (${language}). Geef uitsluitend JSON met goal, now, next, refs (array), links (array met url en time).\n${conversation}`;
};

const decode = output => {
  const text = `${output.stdout ?? ""}\n${output.stderr ?? ""}`;
  const start = text.indexOf("{");
  if (start < 0) throw new Error("De samenvatting bevatte geen JSON.");
  const end = text.lastIndexOf("}");
  const value = JSON.parse(text.slice(start, end + 1));
  return { goal: value.goal ?? "", now: value.now ?? "", next: value.next ?? "", refs: Array.isArray(value.refs) ? value.refs : [], links: Array.isArray(value.links) ? value.links : [] };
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
