// Cmd-click (Ctrl-click) on an image path or `file://` link in a terminal, such as an image pasted
// into pi, opens it in a dialog over the window. A remote, missing or unreadable image passes on
// to the next link handler (`editor-links`).
//
// image() only reads under the app folder, so each click links the file in there under a fresh
// name: a file that changed since the last click isn't served from the image cache. Links older
// than a day are removed on the next click.
import { appHome, exec, openOverlay } from "herdr";

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tiff?|ico|svg)$/i;
const DIR = "data/daily-image-view";

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || source?.machine || !link.path) return "pass";
  const ext = IMAGE.exec(link.path)?.[1]?.toLowerCase();
  if (!ext) return "pass";
  try {
    if ((await exec("test", ["-f", link.path, "-a", "-r", link.path], { timeout: 5000 })).code !== 0) return "pass";
    const dir = `${appHome()}/${DIR}`;
    await exec("mkdir", ["-p", dir]);
    await exec("find", [dir, "-type", "l", "-mmin", "+1440", "-delete"], { timeout: 5000 });
    const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    if ((await exec("ln", ["-s", link.path, `${dir}/${name}`])).code !== 0) return "pass";
    openOverlay({
      mod: "daily-image-view",
      kind: "dialog",
      width: 0.9,
      height: 0.9,
      props: { image: `${DIR}/${name}`, path: link.path },
    });
    return "handled";
  } catch {
    return "pass";
  }
}
