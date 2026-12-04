import { isNative } from "../../native/platform";
import { saveFile } from "../../native/files";

/**
 * Open or save one file of a post. In the phone app there are no tabs and no browser downloads, so the app
 * saves (or just opens) the file itself; in a browser a tab is opened first, then pointed at the file, so
 * it is not taken for a pop-up.
 */
export async function openFile(get: (inline: boolean) => Promise<Blob>, name: string, inline: boolean): Promise<void> {
  if (isNative() || !inline) {
    await saveFile(await get(false), name, { open: inline || isNative(), keep: !inline });
    return;
  }
  const tab = window.open("", "_blank");
  try {
    const url = URL.createObjectURL(await get(true));
    if (tab) tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (x) { tab?.close(); throw x; }
}
