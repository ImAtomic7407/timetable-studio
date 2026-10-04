import { adapter } from "../../adapter";
import { can, defaultPasswordFor, hashPassword } from "../../../domain/auth";
import { PERMISSIONS, type Permission, type User } from "../../../domain/types";
import type { AuthPort, QrStatus, SignInResult } from "./authPort";

/** Without a backend, the app's own matrix is the authority on what a role holds. */
async function localPermissions(user: User): Promise<Permission[]> {
  const snap = await adapter.load();
  return PERMISSIONS.filter((p) => can(snap.permissions, user.role, p));
}

export class MockAuthPort implements AuthPort {
  /** Nothing to restore: without a backend there is no session to come back to. */
  async restore(): Promise<null> {
    return null;
  }

  async signOut(): Promise<void> {
    // No server session to end.
  }

  /** A person's own card, same shape as the admin view of it. */
  async myQrStatus(): Promise<QrStatus> {
    return { hasCredential: false, issuedAt: null, lastUsedAt: null };
  }

  async issueMyQr(): Promise<{ payload: string }> {
    throw new Error("Issuing your own card needs the backend");
  }

  async signInWithPassword(username: string, password: string): Promise<SignInResult> {
    const snap = await adapter.load();
    const user = snap.users.find(
      (u) => u.username.toLowerCase() === username.trim().toLowerCase()
    );

    if (!user || !user.active) {
      return { ok: false, error: "Invalid username or password" };
    }

    const hashed = await hashPassword(password);
    const isSeed = password === defaultPasswordFor(user.username);
    const match = hashed === user.passwordHash || isSeed;

    if (!match) {
      return { ok: false, error: "Invalid username or password" };
    }

    return { ok: true, user, mustChange: user.mustChangePassword, permissions: await localPermissions(user) };
  }

  /**
   * Mock cards carry no secret — they are a demo affordance, so this path is
   * refused outside a dev build. A real deployment signs in by QR only with
   * `auth` pointed at the backend, where the code is a hashed one-off secret.
   */
  async signInWithQr(code: string): Promise<SignInResult> {
    if (!import.meta.env.DEV) {
      return { ok: false, error: "QR sign-in needs the backend — sign in with your username" };
    }

    const snap = await adapter.load();
    const cleanCode = code.trim();

    const user = snap.users.find(
      (u) => u.active && Boolean(u.qrCode) && u.qrCode === cleanCode,
    );

    if (!user) {
      return { ok: false, error: "That code was not recognised" };
    }

    return { ok: true, user, mustChange: false, permissions: await localPermissions(user) };
  }

  async getQrStatus(userId: string): Promise<QrStatus> {
    const snap = await adapter.load();
    const user = snap.users.find((u) => u.id === userId);
    return {
      hasCredential: Boolean(user?.qrCode),
      issuedAt: user?.qrCode ? new Date().toISOString() : null,
      lastUsedAt: user?.lastLoginAt ?? null,
    };
  }

  async issueQr(userId: string): Promise<{ payload: string }> {
    const snap = await adapter.load();
    const payload = `CTSDEV1:${userId}`;
    await adapter.save({
      users: snap.users.map((u) => (u.id === userId ? { ...u, qrCode: payload } : u)),
    });
    return { payload };
  }

  async revokeQr(userId: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      users: snap.users.map((u) => (u.id === userId ? { ...u, qrCode: undefined } : u)),
    });
  }
}

export const mockAuthPort = new MockAuthPort();
