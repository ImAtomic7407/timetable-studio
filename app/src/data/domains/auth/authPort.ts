import type { Permission, User } from "../../../domain/types";

export type SignInResult =
  | { ok: true; user: User; mustChange: boolean; permissions: Permission[] }
  | { ok: false; error: string };

export type QrStatus = {
  hasCredential: boolean;
  issuedAt: string | null;
  lastUsedAt: string | null;
};

export interface AuthPort {
  signInWithPassword(username: string, password: string): Promise<SignInResult>;
  signInWithQr(code: string): Promise<SignInResult>;
  /** Pick up an existing session on reload. `null` when there is none. */
  restore(): Promise<SignInResult | null>;
  signOut(): Promise<void>;
  /** The signed-in person's own card — everyone can see and replace their own. */
  myQrStatus(): Promise<QrStatus>;
  issueMyQr(): Promise<{ payload: string }>;
  getQrStatus(userId: string): Promise<QrStatus>;
  issueQr(userId: string): Promise<{ payload: string; cardCode?: string }>;
  revokeQr(userId: string): Promise<void>;
}
