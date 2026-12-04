/**
 * This phone's own random name, made once and kept. The server only ever sees
 * its hash, and uses it to tell a new phone (ask the date of birth) from one it
 * knows. It is not a secret and opens nothing by itself; it is the only thing
 * this app puts in localStorage about sign-in.
 */
const KEY = "dmu.device";
let memory: string | null = null;

function made(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  // 16 bytes -> 22 base64url characters, the length the server accepts (22 to 64).
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function deviceId(): string {
  try {
    const have = localStorage.getItem(KEY);
    if (have && /^[A-Za-z0-9_-]{22,64}$/.test(have)) return have;
    const id = made();
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    // Storage blocked: a name for this visit only (the server will simply ask again next time).
    return (memory ??= made());
  }
}
