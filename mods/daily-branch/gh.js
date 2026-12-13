// GitHub data for the Branch panel, through the gh CLI. Nothing is assumed installed:
// failures are classified (missing, signedout, offline, error) so the panel can explain them.
// Commands run through `fnox exec` only when fnox is installed and works on that machine.
import { exec } from "herdr";

export class GhError extends Error {
  constructor(kind, text) { super(text); this.kind = kind; }
}

const fnoxWorks = new Map(); // machine -> boolean
async function useFnox(on) {
  const key = on ?? "";
  if (fnoxWorks.has(key)) return fnoxWorks.get(key);
  let ok = false;
  try {
    const r = await exec("sh", ["-c", "command -v fnox >/dev/null 2>&1 && fnox exec -- true >/dev/null 2>&1 && echo yes"], { on, timeout: 15000 });
    ok = r.stdout.trim() === "yes";
  } catch { /* leave false */ }
  fnoxWorks.set(key, ok);
  return ok;
}

function classify(text) {
  if (/ENOENT|not found|No such file|cannot start|could not start|command not found/i.test(text) && /gh\b/i.test(text)) return "missing";
  if (/auth login|not logged|authentication|HTTP 401|bad credentials|GH_TOKEN/i.test(text)) return "signedout";
  if (/could not resolve|connection|timed? ?out|dial tcp|network|unreachable|EOF|rate limit|HTTP 5\d\d/i.test(text)) return "offline";
  return "error";
}

export async function gh(args, { cwd, on, timeout = 45000 } = {}) {
  const fnox = await useFnox(on);
  let r;
  try {
    r = fnox ? await exec("fnox", ["exec", "--", "gh", ...args], { cwd, on, timeout }) : await exec("gh", args, { cwd, on, timeout });
  } catch (error) {
    const text = String(error?.message ?? error);
    throw new GhError(/timed? ?out/i.test(text) ? "offline" : classify(`${text} gh`), text.slice(0, 200));
  }
  if (r.code !== 0) {
    const text = (r.stderr || r.stdout).trim();
    throw new GhError(classify(text), text.split("\n").at(-1)?.slice(0, 200) || "gh failed");
  }
  return r.stdout;
}

const json = async (args, opts) => JSON.parse(await gh(args, opts));
const SELF = {};
export async function viewer(opts) {
  const key = opts.on ?? "";
  if (SELF[key]) return SELF[key];
  return (SELF[key] = (await gh(["api", "user", "-q", ".login"], opts)).trim());
}

const FIELDS = "number,title,state,isDraft,reviewDecision,mergeable,author,baseRefName,headRefName,url,reviewRequests,latestReviews,statusCheckRollup,files,commits,isCrossRepository";
const THREADS = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:50){nodes{isResolved isOutdated path line originalLine comments(first:30){totalCount nodes{author{login} body}}}}}}}`;

const prRepo = (url) => /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/.exec(url ?? "")?.[1] ?? null;
const duration = (a, b) => {
  if (!a) return "";
  const s = Math.max(0, Math.round(((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};
const FAIL = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "STARTUP_FAILURE", "ACTION_REQUIRED", "ERROR"]);

function normChecks(rollup) {
  const byName = new Map();
  for (const c of rollup ?? []) {
    const url = c.detailsUrl || c.targetUrl || "";
    let st, name = c.name || c.context;
    if (c.__typename === "StatusContext") st = c.state === "SUCCESS" ? "pass" : c.state === "PENDING" || c.state === "EXPECTED" ? "run" : "fail";
    else st = c.status !== "COMPLETED" ? "run" : FAIL.has(c.conclusion) ? "fail" : "pass";
    byName.set(name, {
      name, st, url, time: duration(c.startedAt, st === "run" ? null : c.completedAt),
      run: /\/runs\/(\d+)/.exec(url)?.[1] ?? null, job: /\/job\/(\d+)/.exec(url)?.[1] ?? null,
    });
  }
  const order = { fail: 0, run: 1, pass: 2 };
  return [...byName.values()].sort((a, b) => order[a.st] - order[b.st]);
}

function normReviewers(pr) {
  const list = new Map();
  for (const r of pr.latestReviews ?? []) {
    const login = r.author?.login; if (!login) continue;
    const st = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented", DISMISSED: "pending" }[r.state] ?? "pending";
    list.set(login, { login, st });
  }
  for (const q of pr.reviewRequests ?? []) {
    const login = q.login ?? q.slug ?? q.name; if (login && !list.has(login)) list.set(login, { login, st: "requested" });
  }
  return [...list.values()];
}

// Loads one PR with everything the panel shows. `target` is { number, repo } or null (the cwd's branch).
// Resolves { pr: null } when the branch has no PR.
export async function loadPr(target, opts) {
  const args = target?.number ? ["pr", "view", String(target.number), ...(target.repo ? ["--repo", target.repo] : [])] : ["pr", "view"];
  let raw;
  try { raw = await json([...args, "--json", FIELDS], opts); }
  catch (e) { if (e instanceof GhError && /no pull requests found|Could not resolve to a PullRequest/i.test(e.message)) return { pr: null }; throw e; }
  const repo = prRepo(raw.url) ?? target?.repo;
  const [owner, name] = repo.split("/");
  const [me, threads, stack] = await Promise.all([
    viewer(opts).catch(() => ""),
    json(["api", "graphql", "-f", `query=${THREADS}`, "-F", `o=${owner}`, "-F", `r=${name}`, "-F", `n=${raw.number}`], opts)
      .then((d) => d.data?.repository?.pullRequest?.reviewThreads?.nodes ?? []).catch(() => []),
    json(["pr", "list", "--repo", repo, "--state", "open", "--head", raw.baseRefName, "--json", "number,title", "--limit", "1"], opts).catch(() => []),
  ]);
  const reviewers = normReviewers(raw);
  return {
    pr: {
      number: raw.number, title: raw.title, url: raw.url, repo, draft: raw.isDraft, state: raw.state === "OPEN" ? "Open" : raw.state === "MERGED" ? "Merged" : "Closed",
      review: { CHANGES_REQUESTED: "changes", APPROVED: "approved", REVIEW_REQUIRED: "required" }[raw.reviewDecision] ?? null,
      mergeable: raw.mergeable === "CONFLICTING" ? "conflicts" : raw.mergeable === "MERGEABLE" ? "clean" : null,
      author: raw.author?.login ?? "", mine: Boolean(me) && raw.author?.login === me, me,
      base: raw.baseRefName, head: raw.headRefName,
      files: (raw.files ?? []).map((f) => ({ path: f.path, add: f.additions, del: f.deletions })),
      commits: (raw.commits ?? []).slice().reverse().map((c) => ({ sha: (c.oid ?? "").slice(0, 7), subject: c.messageHeadline, at: Date.parse(c.committedDate) || 0 })),
    },
    checks: normChecks(raw.statusCheckRollup),
    reviewers,
    myReview: reviewers.find((r) => r.login === me)?.st ?? "none",
    threads: threads.filter((t) => !t.isResolved).map((t) => ({
      who: t.comments?.nodes?.[0]?.author?.login ?? "", file: t.path, line: t.line ?? t.originalLine, q: (t.comments?.nodes?.[0]?.body ?? "").replace(/\s+/g, " ").slice(0, 220),
      replies: Math.max(0, (t.comments?.totalCount ?? 1) - 1),
    })),
    stackedOn: stack[0] ?? null,
  };
}

// Open PR lists for the full-screen picker and the compare menu.
const LIST = "number,title,author,url,isDraft,reviewDecision,statusCheckRollup,headRefName,repository";
const listState = (p) => {
  const cs = normChecks(p.statusCheckRollup);
  return { ...p, ck: cs.some((c) => c.st === "fail") ? "fail" : cs.some((c) => c.st === "run") ? "run" : cs.length ? "pass" : "none" };
};
export async function openPrs(repo, opts) {
  return (await json(["pr", "list", "--repo", repo, "--state", "open", "--limit", "30", "--json", "number,title,author,url,isDraft,reviewDecision,statusCheckRollup,headRefName"], opts)).map(listState);
}
export async function searchPrs(kind, opts) {
  const q = kind === "needs" ? ["--review-requested", "@me"] : ["--author", "@me", "--review", "required"];
  return (await json(["search", "prs", ...q, "--state", "open", "--limit", "20", "--json", "number,title,author,url,isDraft,repository"], opts)).map((p) => ({ ...p, ck: "none", headRefName: null }));
}

export async function failedLog(check, repo, opts) {
  const args = check.job ? ["run", "view", "--job", check.job, "--log-failed"] : ["run", "view", check.run, "--log-failed"];
  if (repo) args.push("--repo", repo);
  const text = await gh(args, { ...opts, timeout: 60000 });
  return text.replace(/\x1b\[[0-9;]*m/g, "").split("\n").filter(Boolean)
    .map((l) => l.replace(/^[^\t]*\t[^\t]*\t(?:\d{4}-[\d-]+T[\d:.]+Z )?/, "")).slice(-40);
}
export const rerunFailed = async (runs, repo, opts) => {
  for (const id of runs) await gh(["run", "rerun", id, "--failed", ...(repo ? ["--repo", repo] : [])], opts);
};
export const markReady = (n, repo, opts) => gh(["pr", "ready", String(n), "--repo", repo], opts);
export const createPr = (opts) => gh(["pr", "create", "--web"], opts);
