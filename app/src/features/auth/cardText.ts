/**
 * What a hand-held scanner typed into the sign-in page, if it is a card. One QR
 * per person: staff cards start "CTS1:", a student's card is their 27-character
 * student code (the one scanned in class). The server decides whether it is good.
 */
const STUDENT_CODE = /^[0-9A-Z]{27}$/i;

export function looksLikeCard(text: string): boolean {
  const t = text.trim();
  return t.startsWith("CTS") || STUDENT_CODE.test(t);
}
