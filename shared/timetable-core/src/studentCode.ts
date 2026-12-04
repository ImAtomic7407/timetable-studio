/**
 * A student's QR code: their roll number written as 18 characters that do not
 * read as a roll number (26BCA235 becomes something like "K7Q2M0XZ…"). It is
 * not a secret and not a sign-in: anyone who knows the steps below can read it
 * back, which is the point — the attendance app turns a scanned code into a roll
 * number with no database and no key. Nothing about it is stored; the code is
 * always made again from the roll number, so it never changes for a student.
 *
 * The steps, all on the 36 characters 0-9 A-Z (a character's number is its
 * place in that list: 0 → 0, 9 → 9, A → 10, Z → 35):
 *
 *   1. body  = [length of the roll number] + the roll number, filled up to 15
 *              characters with filler (the reader ignores the filler).
 *   2. turn  = (sum of each roll character's number × its place, from 1) mod 36.
 *              Neighbouring roll numbers get different turns, so their codes
 *              look nothing alike.
 *   3. each body character i moves forward by turn + KEY[i] (mod 36).
 *   4. code  = turn character + the 15 moved characters + 2 check characters
 *              (the sum of the first 16, each × its place from 1, mod 1296,
 *              written as two characters). The check stops a misread or some
 *              other QR from being taken for a student.
 *
 * Reading is the same steps backwards. Changing KEY or any step makes every
 * printed code unreadable, so a new form needs a new name, not an edit.
 */

const ABC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const KEY = "XAVIERSCOLLEGE26";
const BODY = 15;
export const STUDENT_CODE_LENGTH = 18;
const MAX_ROLL = BODY - 1;

const num = (ch: string) => ABC.indexOf(ch);
const chr = (n: number) => ABC[((n % 36) + 36) % 36];

function check(first16: string): string {
  let sum = 0;
  for (let i = 0; i < first16.length; i++) sum += num(first16[i]) * (i + 1);
  const c = sum % 1296;
  return chr(Math.floor(c / 36)) + chr(c % 36);
}

/** The 18-character code for a roll number. Throws on something that is not a roll number. */
export function studentCode(rollNo: string): string {
  const roll = rollNo.toUpperCase();
  if (!roll || roll.length > MAX_ROLL || [...roll].some((c) => num(c) < 0)) {
    throw new Error(`Not a roll number: ${rollNo}`);
  }
  let turn = 0;
  for (let i = 0; i < roll.length; i++) turn += num(roll[i]) * (i + 1);
  turn %= 36;

  let body = chr(roll.length) + roll;
  for (let i = body.length; i < BODY; i++) body += chr(i * 7 + turn * 5);

  let out = chr(turn);
  for (let i = 0; i < BODY; i++) out += chr(num(body[i]) + turn + num(KEY[i]));
  return out + check(out);
}

/**
 * The roll number inside a scanned or typed code, or null when it is not a
 * student code (wrong length, a misread, a sign-in card, any other QR).
 * Lower case, spaces and dashes are forgiven.
 */
export function rollFromStudentCode(code: string): string | null {
  const text = (code ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (text.length !== STUDENT_CODE_LENGTH || [...text].some((c) => num(c) < 0)) return null;
  if (check(text.slice(0, 16)) !== text.slice(16)) return null;

  const turn = num(text[0]);
  let body = "";
  for (let i = 0; i < BODY; i++) body += chr(num(text[1 + i]) - turn - num(KEY[i]));
  const len = num(body[0]);
  if (len < 1 || len > MAX_ROLL) return null;
  const roll = body.slice(1, 1 + len);
  // The only proof that matters: the roll number makes exactly this code again.
  return studentCode(roll) === text ? roll : null;
}
