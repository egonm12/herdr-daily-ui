// New space dialog: type a working directory or browse for one.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, exec, home, notify, pickFolder, props, run, setShared } from "herdr";
import { activeProfile, assignNewSpace, ruleMatch, setProfile } from "./profile.js";

const expandHome = f => /^~(?:\/|$)/.test(f) ? home() + f.slice(1) : f;

/** Creates a space on this computer in `folder`; its folder decides its profile for good. */
export async function createLocalSpace(folder, profile) {
  folder = expandHome(folder).replace(/(.)\/+$/, "$1");
  // Request the id from the app so an unrelated space created at the same time is never reassigned.
  const result = await exec("herdr-app", ["do", "space.new", JSON.stringify({ focus: false, machine: "", folder })], { timeout: 8000 });
  const reply = JSON.parse(result.stdout);
  if (!reply.space) throw Error(reply.error ?? "The app did not return a space.");
  // Name it after its folder so the name doesn't follow a terminal that cds elsewhere.
  run("space.rename", { id: reply.space, name: folder.split("/").pop() || "~" });
  // A folder rule decides; without one the space stays in the profile it was made from.
  const target = ruleMatch(folder, null)?.id ?? profile;
  if (target === profile) assignNewSpace(reply.space, profile);
  setShared("profile.list-open", true);
  if (activeProfile() !== target) setProfile(target);
  run("space.select", { id: reply.space });
}

export class NewSpaceDialog {
  constructor(p, cx) {
    this.p = p ?? props() ?? {};
    this.error = "";
    this.busy = false;
    this.input = InputState.new({ value: this.p.folder ?? "", placeholder: "~/development/work/project" });
    this.input.on("submit", (_e, c) => this.create(c));
    this.input.on("change", (_e, c) => { if (this.error) { this.error = ""; c.notify(); } });
    this.input.focus();
  }
  close() { this.input.release(); closeOverlay(this.p.overlay); }
  browse(cx) {
    cx.spawn(async c => {
      const path = await pickFolder({ prompt: "Working directory for the new space" });
      if (path) { this.input.set_value(path); this.error = ""; }
      this.input.focus();
      c.notify();
    });
  }
  create(cx) {
    const raw = this.input.value().trim();
    if (!raw) { this.error = "Enter a folder."; cx.notify(); return; }
    if (!/^(?:~(?:\/|$)|\/)/.test(raw)) { this.error = "Use an absolute path or one starting with ~/."; cx.notify(); return; }
    if (this.busy) return;
    this.busy = true; cx.notify();
    cx.spawn(async c => {
      try {
        const check = await exec("test", ["-d", expandHome(raw)]);
        if (check.code !== 0) throw Error("That folder does not exist.");
        await createLocalSpace(raw, this.p.profile ?? activeProfile());
        this.close();
      } catch (e) {
        this.error = String(e.message ?? e);
        this.busy = false;
        c.notify();
      }
    });
  }
  button(id, text, action, t, primary = false) {
    return h_flex().id(id).h(30).px(12).items_center().justify_center().rounded(6).border(1)
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.background)
      .text_color(primary ? t.solid_foreground : t.foreground).cursor_pointer()
      .on_click((_e, cx) => action(cx)).child(text);
  }
  render(t) {
    return v_flex().id("new-space").size_full().p(16).gap(10).bg(t.popover).rounded(8).border(1).border_color(t.border)
      .text_size(13).text_color(t.foreground)
      .on_key_down(e => { if (e.key === "escape") this.close(); })
      .child(div().text_size(15).font_semibold().child("New space"))
      .child(div().text_color(t.muted).child("Working directory. It decides the space's profile and stays put when a terminal changes folder."))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).child(Input.new(this.input).id("new-space-folder").h(32).w_full().px(8).rounded(6)
          .border(1).border_color(this.error ? t.blocked : t.input).bg(t.background).text_color(t.foreground)))
        .child(this.button("new-space-browse", "Browse…", cx => this.browse(cx), t)))
      .child(div().h(16).text_size(12).text_color(t.blocked).child(this.error))
      .child(h_flex().gap(8).justify_end()
        .child(this.button("new-space-cancel", "Cancel", () => this.close(), t))
        .child(this.button("new-space-create", this.busy ? "Creating…" : "Create", cx => this.create(cx), t, true)));
  }
}
