/** "9 Oct, 6:41 pm": short enough to stay on one line; the year only when it is not this one. */
export function shortWhen(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const year = d.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year, hour: "numeric", minute: "2-digit" });
}
