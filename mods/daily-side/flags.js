// Feature flags: unfinished features ship switched off.
// Each flag is a switch option `flag_<id>` in layouts/daily.json, default false, so it shows
// under Settings > Look and is saved per machine in settings.json (`layouts.daily.flag_<id>`).
// The option's `set.off` hides the flag's layout blocks; code asks `flag(id)` for the rest.
// To add one: declare `flag_<id>` in the layout, add it below, guard its entry points with `flag(id)`.
import { layoutOptions } from "herdr";

export const FLAGS = {
  inbox: "Inbox: capture with Cmd+I and the Inbox panel",
  boards: "Boards: the PR and issue column",
};

export const flag = id => id in FLAGS && layoutOptions()[`flag_${id}`] === true;
