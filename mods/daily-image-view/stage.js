// image() only reads under the app folder, so a local image is linked in there under a fresh
// name: a file that changed since the last time isn't served from the image cache. Links older
// than a day are removed on the next call.
import { appHome, exec } from "herdr";

export const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tiff?|ico|svg)$/i;
export const DIR = "data/daily-image-view";
// Written by a program that can't pass props (pi's image-links extension), read by main.js when
// `mod.open` opens the dialog: { path, at }.
export const REQUEST = `${DIR}/request.json`;

// The app-relative path for image(), or null when the file isn't a readable local image.
export async function stage(path) {
  const ext = IMAGE.exec(path ?? "")?.[1]?.toLowerCase();
  if (!ext) return null;
  if ((await exec("test", ["-f", path, "-a", "-r", path], { timeout: 5000 })).code !== 0) return null;
  const dir = `${appHome()}/${DIR}`;
  await exec("mkdir", ["-p", dir]);
  await exec("find", [dir, "-type", "l", "-mmin", "+1440", "-delete"], { timeout: 5000 });
  const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  if ((await exec("ln", ["-s", path, `${dir}/${name}`])).code !== 0) return null;
  return `${DIR}/${name}`;
}
