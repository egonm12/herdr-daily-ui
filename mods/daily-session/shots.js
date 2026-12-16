import { exec, readTextFile, writeTextFile, home, appHome } from "herdr";

export async function listShots(cwd) {
  const rootResult = await exec("git", ["rev-parse", "--show-toplevel"], { cwd });
  const root = rootResult.code === 0 ? rootResult.stdout.trim() : cwd;
  const folder = `${root}/.screenshots`;
  const listing = await exec("find", [folder, "-maxdepth", "1", "-type", "f", "-name", "*.png"]);
  const paths = listing.code === 0 ? listing.stdout.trim().split("\n").filter(Boolean) : [];
  const shots = [];
  for (const image of paths) {
    const note = await readTextFile(image.replace(/\.png$/, ".md"));
    if (!note) continue;
    const title = note.match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim() ?? image.split("/").at(-1).replace(/\.png$/, "");
    const session = note.match(/^session:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim() ?? null;
    const keep = /^keep:\s*true\s*$/m.test(note);
    const date = image.split("/").at(-1).match(/^(\d{4}-\d\d-\d\d-\d\d\d\d)/)?.[1] ?? null;
    const time = date ? new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +date.slice(11, 13), +date.slice(13, 15)).getTime() : 0;
    shots.push({ image, title, session, keep, date, time, note: note.split(/^---\s*$/m).slice(2).join("\n").trim() });
  }
  // image() only reads under the app folder, so link the project's shot folder there.
  const key = folder.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const link = `data/daily-session/shots/${key}`;
  if (shots.length) {
    await exec("mkdir", ["-p", `${appHome()}/data/daily-session/shots`]);
    await exec("ln", ["-sfn", folder, `${appHome()}/${link}`]);
  }
  for (const shot of shots) shot.thumb = `${link}/${shot.image.split("/").at(-1)}`;
  return { folder, shots: shots.sort((a, b) => b.image.localeCompare(a.image)) };
}

export async function cleanupShots(folder, shots) {
  const stamp = `daily-session.cleanup.${folder}`;
  const today = new Date().toISOString().slice(0, 10);
  if (localStorage.getItem(stamp) === today) return;
  for (const shot of shots) {
    if (shot.keep) continue;
    let expired = false;
    if (shot.session) {
      const transcript = shot.session.startsWith("/") ? shot.session : null;
      const located = transcript ? transcript : (await exec("find", [`${home()}/.pi/agent/sessions`, "-type", "f", "-name", `*${shot.session}*.jsonl`, "-print", "-quit"])).stdout.trim();
      if (!located) expired = true;
      else {
        const result = await exec("stat", ["-f", "%m", located]);
        expired = result.code !== 0 || Date.now() - Number(result.stdout.trim()) * 1000 > 30 * 86400000;
      }
    } else {
      const shotDate = new Date(shot.date.replace(/^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)$/, "$1-$2-$3T$4:$5:00"));
      expired = !Number.isNaN(+shotDate) && Date.now() - +shotDate > 30 * 86400000;
    }
    if (expired) {
      await exec("rm", ["-f", shot.image, shot.image.replace(/\.png$/, ".md")]);
    }
  }
  localStorage.setItem(stamp, today);
}

export async function keepShot(shot) {
  const path = shot.image.replace(/\.png$/, ".md"), old = await readTextFile(path);
  if (old && !shot.keep) await writeTextFile(path, old.replace(/^---\s*\n/, "---\nkeep: true\n"), old);
}
