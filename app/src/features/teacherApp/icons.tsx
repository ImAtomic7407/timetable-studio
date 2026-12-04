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
/** A QR frame, for scanning students' codes. */
export const SCAN = '<path d="M2.5 6V3.5a1 1 0 011-1H6M12 2.5h2.5a1 1 0 011 1V6M15.5 12v2.5a1 1 0 01-1 1H12M6 15.5H3.5a1 1 0 01-1-1V12M5.5 9h7"/>';
/** Three dots, for the More button of the phone bar. */
export const MORE = '<circle cx="4" cy="9" r="1.1"/><circle cx="9" cy="9" r="1.1"/><circle cx="14" cy="9" r="1.1"/>';
export const TAB_ICONS = {
  today: '<circle cx="9" cy="9" r="6.5"/><path d="M9 5.5V9l2.5 1.5"/>',
  timetable: '<rect x="2.5" y="3.5" width="13" height="12" rx="2"/><path d="M2.5 7.5h13M6.5 2v3M11.5 2v3"/>',
  attendance: '<rect x="3" y="2.5" width="12" height="13" rx="2"/><path d="M6.5 2.5v-1M11.5 2.5v-1M6 9.5l2 2 4-4.5"/>',
  messages: '<path d="M3 4.5h12v8H8l-3.5 3v-3H3z"/>',
  doubts: '<path d="M3 3.5h12v8.5H9.5L6 15v-3H3z"/><path d="M7.2 6.6a1.9 1.9 0 013.6.6c0 1.2-1.8 1.4-1.8 2.4M9 10.9v.1"/>',
  leave: '<path d="M3 15.5c3-1 5-4 5.5-9M8.5 6.5C10 3 13 2.5 15.5 2.5c0 3-1.5 6-6 6.5"/>',
  material: '<path d="M4 2.5h6.5L14 6v9.5H4z"/><path d="M10.5 2.5V6H14M6.5 9.5h5M6.5 12h5"/>',
  homework: '<path d="M3.5 3.5h11v12h-11z"/><path d="M6.5 7l1.2 1.2L10 6M6.5 11.5h5"/>',
  settings: '<circle cx="9" cy="9" r="2.4"/><path d="M9 2v2M9 14v2M2 9h2M14 9h2M4 4l1.4 1.4M12.6 12.6 14 14M4 14l1.4-1.4M12.6 5.4 14 4"/>',
} as const;
