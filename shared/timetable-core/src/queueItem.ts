/**
 * A waiting item on the phone: something a teacher did while the college computer could
 * not be reached (a student scanned, a mark changed), kept to be sent later with no
 * sign-in. The phone signs it when it is made, with the mark key it got at its last
 * online sign-in; the server checks the signature, so a made-up item is refused.
 * The server and the phone both build the signed text here so they always agree.
 *
 * An item holds a student's code or id and present/absent only: no names, phones or photos.
 */
export const ITEM_KINDS = ["attendance.scan", "attendance.mark"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** What was done: the class and period on a day, plus a card code (scan) or a student and a mark. */
export type ScanPayload = { date: string; period: number; classId: string; code: string };
export type MarkPayload = { date: string; period: number; classId: string; studentId: string; present: boolean };

export type QueueItem = {
  itemId: string;
  kind: ItemKind;
  userId: string;
  deviceId: string;
  /** The phone's clock when it was done, as an ISO time. */
  madeAt: string;
  /** The payload as JSON text, signed exactly as written. */
  payload: string;
  /** HMAC-SHA256 of `signedText(item)`, base64url. */
  sig: string;
};

export const ITEM_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The text that is signed: every field that matters, in a fixed order. */
export function signedText(i: Pick<QueueItem, "itemId" | "kind" | "userId" | "deviceId" | "madeAt" | "payload">): string {
  return ["dmu-item-1", i.itemId, i.kind, i.userId, i.deviceId, i.madeAt, i.payload].join("\n");
}
