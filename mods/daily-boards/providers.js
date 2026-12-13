// Where a space's Boards get pull requests and issues, and how each provider is reached.
// Nothing is assumed installed: gh, the jira CLI, curl and fnox are each checked before use.
import { appHome, exec, readTextFile, shared } from "herdr";

export const SOURCES_KEY = "boards.space-sources";
export const TRACKERS = ["none", "github", "jira", "linear"];
export const TRACKER_NAMES = { none: "None", github: "GitHub Issues", jira: "Jira", linear: "Linear" };
// The Jira site for spaces saved before sites were per space, from the untracked
// mods/daily-boards/local.json: { "jiraSite": "https://company.atlassian.net" }.
let legacyHost = "";
export const legacyJiraHost = () => legacyHost;
let localLoaded = false;
// Each caller reads for itself: a promise kept across mod copies would hang once
// the copy that started it closes (closing a copy cancels its pending calls).
export async function loadLocal() {
  if (localLoaded) return;
  try {
    const site = JSON.parse(await readTextFile(`${appHome()}/mods/daily-boards/local.json`) ?? "{}").jiraSite;
    if (typeof site === "string") legacyHost = normSite(site);
  } catch { /* no local settings */ }
  localLoaded = true;
}

const repoPattern = /^[\w.-]+(?:\/[\w.-]+)?$/;
export const projectKey = /^[A-Z][A-Z0-9_]{0,30}$/;
const strings = v => Array.isArray(v) ? v.filter(x => typeof x === "string") : [];
export const unique = (items, key) => [...new Map(items.map(item => [key(item), item])).values()];
export const errorText = error => String(error?.message ?? error).slice(0, 160);

// "https://github.com/northwind/herdr.git", "northwind/herdr" or "northwind" to "northwind/herdr" or "northwind".
export function normRepo(text) {
  const s = String(text ?? "").trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "").replace(/^git@github\.com:/i, "")
    .replace(/\.git$/i, "").replace(/\/+$/, "");
  return repoPattern.test(s) ? s : null;
}
export const normSite = text => {
  const host = String(text ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  return /^[a-z\d][a-z\d.-]*\.[a-z]{2,}$/.test(host) ? host : "";
};
export const normKey = text => { const k = String(text ?? "").trim().toUpperCase(); return projectKey.test(k) ? k : ""; };
const normRepos = list => unique(list.map(normRepo).filter(Boolean), r => r.toLowerCase());
const normKeys = list => [...new Set(list.map(normKey).filter(Boolean))];

// One shape for every space; older saved shapes are read and upgraded on the next save.
export function spaceSources(spaceId) {
  const all = shared(SOURCES_KEY) ?? {};
  const raw = spaceId && Object.prototype.hasOwnProperty.call(all, spaceId) ? all[spaceId] : undefined;
  if (raw && typeof raw === "object" && raw.v === 2) return {
    remote: raw.remote !== false, repos: normRepos(strings(raw.repos)),
    tracker: TRACKERS.includes(raw.tracker) ? raw.tracker : "none",
    jiraSite: normSite(raw.jiraSite), jira: normKeys(strings(raw.jira)), linearTeam: normKey(raw.linearTeam),
  };
  if (raw && typeof raw === "object") { // first version: {gh, jiraSite, jira}
    const repos = normRepos(strings(raw.gh)), jira = normKeys(strings(raw.jira));
    return { remote: repos.length === 0, repos, tracker: jira.length ? "jira" : "none",
      jiraSite: normSite(raw.jiraSite) || (jira.length ? legacyHost : ""), jira, linearTeam: "" };
  }
  if (raw === null) return { remote: true, repos: [], tracker: "none", jiraSite: "", jira: [], linearTeam: "" };
  const legacy = spaceId && shared("boards.jira-projects")?.[spaceId];
  const project = normKey(legacy);
  return { remote: true, repos: [], tracker: project ? "jira" : "none",
    jiraSite: project ? legacyHost : "", jira: project ? [project] : [], linearTeam: "" };
}

// ---------------------------------------------------------------------------
// Running tools. Secrets come from the environment; when fnox is installed and
// works here, commands run through `fnox exec` so its secrets are there too.

const WITH_SECRETS = `if command -v fnox >/dev/null 2>&1 && fnox exec -- true >/dev/null 2>&1; then exec fnox exec -- sh -c "$0" boards "$@"; fi
exec sh -c "$0" boards "$@"`;
const withSecrets = (script, args, timeout = 60000) => exec("sh", ["-c", WITH_SECRETS, script, ...args], { timeout });

const JIRA_SERVER = `config=\${JIRA_CONFIG_FILE:-$HOME/.config/.jira/.config.yml}
server=$(awk '
  /^server[[:space:]]*:/ {
    count++; sub(/^[^:]*:[[:space:]]*/, ""); sub(/[[:space:]]+$/, "");
    gsub(/^"|"$/, ""); sub(/\\/+$/, ""); sub(/^https?:\\/\\//, ""); print tolower($0)
  }
  END { if (count != 1) exit 1 }
' "$config" 2>/dev/null) || server=
token=\${JIRA_API_TOKEN:-}
if [ -z "$token" ] && [ "$server" = "$2" ]; then token=\${ATLASSIAN_API_TOKEN:-}; fi`;

const CHECK = `case "$1" in
github)
  command -v gh >/dev/null 2>&1 || { echo "missing|gh is not installed"; exit 0; }
  gh auth status >/dev/null 2>&1 || { echo "missing|gh is not signed in"; exit 0; }
  echo "ready|Signed in with gh" ;;
jira)
  command -v jira >/dev/null 2>&1 || { echo "missing|jira CLI is not installed"; exit 0; }
  ${JIRA_SERVER.replace(/\$2/g, "$3")}
  [ -f "$config" ] && [ -n "$server" ] || { echo "missing|jira CLI is not configured yet"; exit 0; }
  site=\${2:-$server}
  [ "$server" = "$site" ] || { echo "missing|jira CLI is set up for $server, not $site"; exit 0; }
  [ -n "$token" ] || { echo "missing|No Jira API token found"; exit 0; }
  echo "ready|jira CLI set up for $server|$server" ;;
linear)
  [ -n "\${LINEAR_API_KEY:-}" ] || { echo "missing|No Linear API key found"; exit 0; }
  command -v curl >/dev/null 2>&1 || { echo "missing|curl is not installed"; exit 0; }
  out=$(curl -sS -m 10 https://api.linear.app/graphql -H 'Content-Type: application/json' \\
    -H "Authorization: $LINEAR_API_KEY" --data '{"query":"{ viewer { name } }"}' 2>&1)
  case "$out" in *'"viewer"'*) echo "ready|Linear API key works" ;; *) echo "missing|Linear did not accept the API key" ;; esac ;;
esac`;

// {state: "ready" | "missing", text}. Never throws.
export async function checkProvider(provider, { jiraSite = "" } = {}) {
  try {
    const r = await withSecrets(CHECK, [provider, jiraSite, legacyHost], 20000);
    const line = r.stdout.trim().split("\n").at(-1) ?? "";
    const [state, text = "", site = ""] = line.split("|");
    if (state === "ready" || state === "missing") return { state, text, site };
    return { state: "missing", text: (r.stderr.trim().split("\n").at(-1) || "Could not check").slice(0, 120) };
  } catch (error) {
    return { state: "missing", text: errorText(error) };
  }
}

// What a person or an agent does to make a provider ready.
export function setupFor(provider, { jiraSite = "", jira = [], linearTeam = "" } = {}) {
  const site = jiraSite || "your-company.atlassian.net";
  const key = jira[0] || "KEY";
  const secrets = "If this Mac already uses a secret manager (fnox, 1Password CLI, the keychain or similar), store the token there and make it available to programs Herdr starts; Herdr runs its commands through `fnox exec` when fnox is installed. If none is in use, ask me how I want to store it. Never print the token.";
  if (provider === "github") return {
    title: "Set up GitHub for Boards",
    command: "brew install gh\ngh auth login",
    task: "Set up the GitHub CLI on this Mac for Herdr's Boards panel, which runs `gh search prs` and `gh search issues`. Install gh if it is missing, using the package manager this Mac already uses, then sign in with `gh auth login`. Done when `gh auth status` succeeds.",
  };
  if (provider === "jira") return {
    title: "Set up Jira for Boards",
    command: `brew install ankitpokhrel/jira-cli/jira-cli\njira init --installation cloud --server https://${site}\nexport JIRA_API_TOKEN=…   # in your shell profile or secret manager`,
    task: `Set up Jira access for Herdr's Boards panel. It runs \`jira issue list -p ${key}\` with ankitpokhrel/jira-cli against https://${site}, using an API token in JIRA_API_TOKEN. Install jira-cli if it is missing (with the package manager this Mac already uses), run \`jira init\` for that site, and make JIRA_API_TOKEN available. ${secrets} Done when \`jira issue list -p ${key} --plain | head\` works.`,
  };
  if (provider === "linear") return {
    title: "Set up Linear for Boards",
    command: "# Create a personal API key in Linear: Settings > Security & access\nexport LINEAR_API_KEY=…   # in your shell profile or secret manager",
    task: `Set up Linear access for Herdr's Boards panel. It calls the Linear GraphQL API with curl, using a personal API key in LINEAR_API_KEY${linearTeam ? `, for team ${linearTeam}` : ""}. Help me create the key (Linear: Settings > Security & access) and make LINEAR_API_KEY available. ${secrets} Done when \`curl -s https://api.linear.app/graphql -H "Authorization: $LINEAR_API_KEY" -H 'Content-Type: application/json' --data '{"query":"{ viewer { name } }"}'\` returns your name.`,
  };
  return null;
}

// ---------------------------------------------------------------------------
// Fetching.

const FIELDS = "number,title,repository,isDraft,url,createdAt,updatedAt";
const notInstalled = (error, tool) => /ENOENT|not found|No such file|cannot start|could not start/i.test(errorText(error))
  ? new Error(`${tool} is not installed`) : error;

async function gh(args, timeout = 60000) {
  let r;
  try { r = await exec("gh", args, { timeout }); } catch (error) { throw notInstalled(error, "gh"); }
  if (r.code !== 0) {
    const text = r.stderr.trim();
    throw new Error(/auth login|not logged/i.test(text) ? "gh is not signed in" : text.split("\n").at(-1) || "gh failed");
  }
  return JSON.parse(r.stdout);
}
const scopeArgs = source => source.includes("/") ? ["--repo", source] : ["--owner", source];
const inScope = (source, repo) => {
  const name = repo?.nameWithOwner?.toLowerCase(), s = source.toLowerCase();
  return Boolean(name && (source.includes("/") ? name === s : name.startsWith(s + "/")));
};

export async function originRepo(space, cwd) {
  if (!space || !cwd) return null;
  try {
    const r = await exec("git", ["remote", "get-url", "origin"], { cwd, on: space.machine, timeout: 4000 });
    if (r.code !== 0) return null;
    return normRepo(r.stdout.trim());
  } catch { return null; }
}

const prQueries = {
  mine: ["--author", "@me"],
  changes: ["--author", "@me", "--review", "changes_requested"],
  approved: ["--author", "@me", "--review", "approved"],
  reviews: ["--review-requested", "@me"],
};
export async function pullRequests(sources) {
  const data = { mine: [], changes: [], approved: [], reviews: [], prError: null };
  await Promise.all(Object.entries(prQueries).map(async ([key, args]) => {
    const results = await Promise.allSettled(sources.map(async source =>
      (await gh(["search", "prs", ...scopeArgs(source), "--state", "open", "--limit", "50", "--json", FIELDS, ...args]))
        .filter(pr => inScope(source, pr.repository))));
    data[key] = unique(results.flatMap(r => r.status === "fulfilled" ? r.value : []), pr => pr.url);
    const error = results.find(r => r.status === "rejected");
    if (error) data.prError ??= errorText(error.reason);
  }));
  return data;
}

async function githubIssues(sources) {
  if (!sources.length) throw new Error("Add a repository under Pull requests");
  const results = await Promise.allSettled(sources.map(async source =>
    (await gh(["search", "issues", ...scopeArgs(source), "--assignee", "@me", "--state", "open", "--limit", "50",
      "--json", "number,title,url,repository,updatedAt"])).filter(i => inScope(source, i.repository))));
  const error = results.find(r => r.status === "rejected");
  const items = unique(results.flatMap(r => r.status === "fulfilled" ? r.value : []), i => i.url);
  if (!items.length && error) throw error.reason;
  return items.map(i => ({ key: `${i.repository.name} #${i.number}`, title: i.title, url: i.url, status: "", updatedAt: i.updatedAt }));
}

// The jira CLI takes its server from its own configuration. Match that trusted
// destination; a site typed into Herdr is never sent a token by itself.
const JIRA_LIST = `command -v jira >/dev/null 2>&1 || { echo "jira CLI is not installed" >&2; exit 1; }
${JIRA_SERVER}
if [ -z "$server" ] || [ "$server" != "$1" ]; then echo "jira CLI is not set up for $1" >&2; exit 1; fi
[ -n "$token" ] || { echo "No Jira API token found" >&2; exit 1; }
export JIRA_API_TOKEN="$token"; unset ATLASSIAN_API_TOKEN
exec jira --config "$config" issue list -p "$3" -q "$4" --plain --no-headers --columns key,status,summary --delimiter '|'`;
const JQL = "assignee = currentUser() AND statusCategory != Done";

async function jiraProject(site, project) {
  const r = await withSecrets(JIRA_LIST, [site, legacyHost, project, JQL], 90000);
  const text = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  if (/No result found/i.test(text)) return [];
  if (r.code !== 0) throw new Error(text.trim().split("\n").at(-1) || "jira failed");
  return r.stdout.split("\n").filter(Boolean).map(line => {
    const [key, status, ...rest] = line.split("|").map(s => s.trim());
    return { key, status, title: rest.join("|"), url: `https://${site}/browse/${key}` };
  }).filter(i => i.key.startsWith(`${project}-`) && /^\d+$/.test(i.key.slice(project.length + 1)));
}

const LINEAR_QUERY = `query($team: String!) { viewer { assignedIssues(first: 50, filter: {
  team: { key: { eq: $team } }, state: { type: { nin: ["completed", "canceled"] } } }) {
  nodes { identifier title url state { name } } } } }`;
const LINEAR_FETCH = `[ -n "\${LINEAR_API_KEY:-}" ] || { echo "No Linear API key found" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl is not installed" >&2; exit 1; }
exec curl -sS -m 30 https://api.linear.app/graphql -H 'Content-Type: application/json' -H "Authorization: $LINEAR_API_KEY" --data "$1"`;

async function linearIssues(team) {
  const r = await withSecrets(LINEAR_FETCH, [JSON.stringify({ query: LINEAR_QUERY, variables: { team } })], 45000);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").at(-1) || "Linear request failed");
  const body = JSON.parse(r.stdout);
  if (body.errors?.length) throw new Error(body.errors[0].message || "Linear request failed");
  return (body.data?.viewer?.assignedIssues?.nodes ?? [])
    .map(i => ({ key: i.identifier, title: i.title, url: i.url, status: i.state?.name ?? "" }));
}

// Issues for the space's one tracker. Returns {issues, issueError}.
export async function issues(src, prSources) {
  try {
    if (src.tracker === "github") return { issues: await githubIssues(prSources), issueError: null };
    if (src.tracker === "jira") {
      if (!src.jiraSite || !src.jira.length) throw new Error("Add a Jira site and project key");
      const results = await Promise.allSettled(src.jira.map(p => jiraProject(src.jiraSite, p)));
      const error = results.find(r => r.status === "rejected");
      return { issues: results.flatMap(r => r.status === "fulfilled" ? r.value : []), issueError: error ? errorText(error.reason) : null };
    }
    if (src.tracker === "linear") {
      if (!src.linearTeam) throw new Error("Add a Linear team key");
      return { issues: await linearIssues(src.linearTeam), issueError: null };
    }
    return { issues: [], issueError: null };
  } catch (error) {
    return { issues: [], issueError: errorText(error) };
  }
}

// An error a provider setup fixes, rather than a retry.
export const isSetupError = text => /not installed|not signed in|not set up|not configured|No .* (token|key) found|Add a |did not accept/i.test(text ?? "");
