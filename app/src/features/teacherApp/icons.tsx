/** The teacher side's line icons, drawn on an 18px grid like the prototype. */
export function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: d }} />
  );
}
export const CHECK = '<path d="M3.5 9.5l3.5 3.5 7.5-8"/>';
export const BELL = '<path d="M4 7.5a5 5 0 0110 0c0 4 1.5 5 1.5 5h-13S4 11.5 4 7.5zM7.5 15a1.6 1.6 0 003 0"/>';
export const UP = '<path d="M9 14V4M4.5 8.5 9 4l4.5 4.5"/>';
export const TAB_ICONS = {
  today: '<circle cx="9" cy="9" r="6.5"/><path d="M9 5.5V9l2.5 1.5"/>',
  timetable: '<rect x="2.5" y="3.5" width="13" height="12" rx="2"/><path d="M2.5 7.5h13M6.5 2v3M11.5 2v3"/>',
  messages: '<path d="M3 4.5h12v8H8l-3.5 3v-3H3z"/>',
  leave: '<path d="M3 15.5c3-1 5-4 5.5-9M8.5 6.5C10 3 13 2.5 15.5 2.5c0 3-1.5 6-6 6.5"/>',
  settings: '<circle cx="9" cy="9" r="2.4"/><path d="M9 2v2M9 14v2M2 9h2M14 9h2M4 4l1.4 1.4M12.6 12.6 14 14M4 14l1.4-1.4M12.6 5.4 14 4"/>',
} as const;
