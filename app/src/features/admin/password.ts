import { MIN_PASSWORD } from "../teacherApp/teacherApi";

/** What is wrong with a password change before it is sent, in plain words, or null when it can go. */
export function passwordProblem(current: string, next: string, again: string): string | null {
  if (!current) return "Enter your current password.";
  if (next.length < MIN_PASSWORD) return `The new password needs at least ${MIN_PASSWORD} characters.`;
  if (next === current) return "Choose a password different from the current one.";
  if (next !== again) return "The two new passwords do not match.";
  return null;
}
