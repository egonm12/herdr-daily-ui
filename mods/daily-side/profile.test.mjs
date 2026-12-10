import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./profile.js", import.meta.url), "utf8");
let instance = 0;
async function model() {
  const state = new Map([["profile.active", "work"], ["profile.spaces", {vault: "personal"}]]);
  const rows = [
    {id: "work", active: true, machine: null, folder: "/Users/example/dev/work"},
    {id: "config", active: false, machine: null, folder: "/Users/example/.config/herdr-app"},
    {id: "vault", active: false, machine: null, folder: "/Users/example/vault"},
    {id: "sibling", active: false, machine: null, folder: "/Users/example/.config-old"},
  ];
  const select = id => rows.forEach(s => { s.active = s.id === id; });
  globalThis.__dailyProfileTestHost = {
    home: () => "/Users/example", spaces: () => rows, shared: key => state.get(key), setShared: (key, value) => state.set(key, value),
    run: (command, args) => { assert.equal(command, "space.select"); select(args.id); },
  };
  const mocked = source.replace(/^import .* from "herdr";$/m, "const {home, run, setShared, shared, spaces} = globalThis.__dailyProfileTestHost;");
  const api = await import(`data:text/javascript;base64,${Buffer.from(`${mocked}\n// ${++instance}`).toString("base64")}`);
  delete globalThis.__dailyProfileTestHost;
  return {api, rows, select};
}

test("legacy overrides and folder boundaries survive migration", async () => {
  const {api, rows} = await model();
  assert.deepEqual(rows.map(s => api.profileOf(s)), ["work", "personal", "personal", "work"]);
  const p = api.addProfile();
  api.updateProfile(p.id, {rules: ["~/.config/herdr-app", "~/vault"]});
  assert.equal(api.profileOf(rows[1]), p.id);
  assert.equal(api.profileOf(rows[2]), "personal");
  assert.throws(() => api.updateProfile(p.id, {rules: ["~/.config"]}), /already assigned/i);
});

test("switching restores the last space and an empty profile stays active", async () => {
  const {api, rows, select} = await model();
  api.followShownSpace();
  api.setProfile("personal");
  select("vault"); api.followShownSpace();
  const p = api.addProfile();
  api.setProfile(p.id); api.followShownSpace();
  assert.equal(api.activeProfile(), p.id);
  assert.equal(rows.some(s => s.active && api.inProfile(s)), false);
  api.setProfile("work"); api.followShownSpace();
  api.setProfile("personal"); api.followShownSpace();
  assert.equal(rows.find(s => s.active).id, "vault");
  select("work"); api.followShownSpace();
  assert.equal(api.activeProfile(), "work");
});

test("created spaces keep their creating profile and deletion needs a destination", async () => {
  const {api, rows} = await model();
  const p = api.addProfile();
  api.assignNewSpace("config", p.id);
  assert.equal(api.profileOf(rows[1]), p.id);
  assert.throws(() => api.deleteProfile(p.id), /choose/i);
  api.reorderProfile(p.id, -2);
  assert.equal(api.profiles()[0].id, p.id);
  api.deleteProfile(p.id, "work");
  assert.equal(api.profileOf(rows[1]), "work");
  api.deleteProfile("personal", "work");
  assert.throws(() => api.deleteProfile("work"), /at least one/i);
});
