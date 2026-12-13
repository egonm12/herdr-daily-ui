// Local git facts for the Branch panel. Reads write nothing under .git, so the
// folder watch never sees our own refresh.
import { exec } from "herdr";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

async function git(cwd, on, args, timeout = 20000) {
  try {
    const r = await exec("git", [...READ, ...args], { cwd, on, timeout });
    return r.code === 0 ? r.stdout : null;
  } catch { return null; }
}

// "git@github.com:owner/repo.git" or "https://github.com/owner/repo" to "owner/repo".
export function repoSlug(url) {
  const m = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url ?? "").trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

const parseNumstat = (text) => {
  const files = [];
  for (const line of (text ?? "").split("\n")) {
    const [a, d, ...rest] = line.split("\t");
    if (!rest.length) continue;
    const path = rest.join("\t");
    files.push({ path, add: Number(a) || 0, del: Number(d) || 0 });
  }
  return files;
};

// Remote names are "origin/main"; a base can be given as "main" or "origin/main".
async function resolveRef(cwd, on, name) {
  if (!name) return null;
  for (const ref of name.startsWith("origin/") ? [name, name.slice(7)] : [`origin/${name}`, name]) {
    if (await git(cwd, on, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) return ref;
  }
  return null;
}

async function defaultBase(cwd, on) {
  const head = (await git(cwd, on, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))?.trim();
  if (head) return head;
  for (const name of ["main", "master"]) {
    const ref = await resolveRef(cwd, on, name);
    if (ref) return ref;
  }
  return null;
}

// Everything the panel shows without GitHub. `override` is the user's chosen base for this branch.
export async function readLocal(cwd, on, { override = null, prBase = null } = {}) {
  const top = (await git(cwd, on, ["rev-parse", "--show-toplevel"]))?.trim();
  if (!top) return { notRepo: true, cwd };
  const [branch, head, dirs, origin, def, status] = await Promise.all([
    git(top, on, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
    git(top, on, ["rev-parse", "--short", "HEAD"]),
    git(top, on, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]),
    git(top, on, ["remote", "get-url", "origin"]),
    defaultBase(top, on),
    git(top, on, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal"]),
  ]);
  const [gitDir, common] = (dirs ?? "").trim().split("\n");
  const local = {
    root: top, branch: branch?.trim() || null, head: head?.trim() || null, detached: !branch?.trim(),
    repo: repoSlug(origin), worktree: gitDir && common && gitDir !== common ? top.split("/").pop() : null,
    defaultRef: def, defaultName: def?.replace(/^origin\//, "") ?? null, files: [], commits: [], ahead: 0, behind: 0,
    base: null, baseRef: null, uncommitted: [],
  };
  local.uncommitted = (status ?? "").split("\0").filter(Boolean).map((e) => {
    const xy = e.slice(0, 2), path = e.slice(3);
    return { path, status: xy.includes("U") || xy === "AA" || xy === "DD" ? "U" : xy.includes("D") ? "D" : xy === "??" || xy.includes("A") ? "A" : "M" };
  });
  local.isDefault = !local.detached && local.branch === local.defaultName;
  const fmt = "--format=%h%x1f%s%x1f%ct";
  const parseLog = (t) => (t ?? "").split("\n").filter(Boolean).map((l) => { const [sha, subject, at] = l.split("\x1f"); return { sha, subject, at: Number(at) * 1000 }; });
  if (local.detached || !local.head) {
    local.commits = parseLog(await git(top, on, ["log", fmt, "-n", "10"]));
    return local;
  }
  if (local.isDefault) {
    const up = await resolveRef(top, on, `origin/${local.branch}`);
    local.base = up ?? local.defaultName; local.baseRef = up;
    if (up) {
      const counts = (await git(top, on, ["rev-list", "--left-right", "--count", `${up}...HEAD`]))?.trim().split(/\s+/);
      local.behind = Number(counts?.[0]) || 0; local.ahead = Number(counts?.[1]) || 0;
    }
    local.commits = parseLog(await git(top, on, ["log", fmt, "-n", "10"]));
    return local;
  }
  const wanted = override ?? prBase ?? def;
  const ref = (await resolveRef(top, on, wanted)) ?? def;
  local.base = override ?? prBase ?? def?.replace(/^origin\//, "") ?? null;
  local.baseRef = ref;
  if (ref) {
    const mb = (await git(top, on, ["merge-base", "HEAD", ref]))?.trim();
    const [counts, nums, log] = await Promise.all([
      git(top, on, ["rev-list", "--left-right", "--count", `${ref}...HEAD`]),
      mb ? git(top, on, ["diff", "--numstat", "--no-renames", "--no-ext-diff", mb, "HEAD"]) : null,
      git(top, on, ["log", fmt, "-n", "30", `${ref}..HEAD`]),
    ]);
    const c = counts?.trim().split(/\s+/);
    local.behind = Number(c?.[0]) || 0; local.ahead = Number(c?.[1]) || 0;
    local.files = parseNumstat(nums);
    local.commits = parseLog(log);
  } else {
    local.commits = parseLog(await git(top, on, ["log", fmt, "-n", "10"]));
  }
  return local;
}

// Local branches that other open PRs use as their head, for the compare menu.
export async function localBranches(cwd, on) {
  const t = await git(cwd, on, ["for-each-ref", "--format=%(refname:short)", "--sort=-committerdate", "--count=12", "refs/heads"]);
  return (t ?? "").split("\n").filter(Boolean);
}

export const ago = (ms) => {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h` : h < 48 ? "yesterday" : `${Math.round(h / 24)}d`;
};

// The checkout (main or linked worktree) that has `branch` checked out, or null.
export async function findWorktree(cwd, on, branch) {
  const text = await git(cwd, on, ["worktree", "list", "--porcelain"]);
  for (const block of (text ?? "").split("\n\n")) {
    const path = /^worktree (.+)$/m.exec(block)?.[1], b = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (path && b === branch) return path;
  }
  return null;
}
