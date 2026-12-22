// Keep work the user is likely to reopen in Links. Source files still appear in Eerder.
const localDocument = /\.(?:md|mdx|markdown|txt|rst|adoc|org|pdf|docx?|odt|rtf|pages|xlsx?|ods|csv|tsv|numbers|pptx?|odp|key)$/i;

export function quickLinks(links) {
  const rank = link => link.kind === "file" ? 1 : 0;
  return links.filter(link => link.kind !== "file" || localDocument.test(link.path ?? link.name ?? ""))
    .sort((a, b) => rank(a) - rank(b) || Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

const normalize = text => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function searchLinks(links, query) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  return links.filter(link => {
    const haystack = normalize([link.name, link.path, link.detail, link.url].join(" "));
    return terms.every(term => haystack.includes(term));
  });
}
