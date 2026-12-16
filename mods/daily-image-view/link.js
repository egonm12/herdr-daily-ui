// Cmd-click (Ctrl-click) on an image path or `file://` link in a terminal opens it in a dialog
// over the window. A remote, missing or unreadable image passes on to the next link handler
// (`editor-links`). Programs that take the mouse themselves (pi in fullscreen) never get here:
// they open the dialog with `mod.open` and a request file instead (see stage.js and main.js).
import { openOverlay } from "herdr";
import { stage } from "./stage.js";

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || source?.machine || !link.path) return "pass";
  try {
    const image = await stage(link.path);
    if (!image) return "pass";
    openOverlay({
      mod: "daily-image-view",
      kind: "dialog",
      width: 0.9,
      height: 0.9,
      props: { image, path: link.path },
    });
    return "handled";
  } catch {
    return "pass";
  }
}
