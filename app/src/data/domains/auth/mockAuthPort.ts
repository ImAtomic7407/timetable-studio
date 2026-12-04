import { adapter } from "../../adapter";
import { can, defaultPasswordFor, hashPassword } from "../../../domain/auth";
import { PERMISSIONS, type Permission, type User } from "../../../domain/types";
import type { AuthPort, FaceInfo, FaceRegisteredRow, IssuedCard, OwnFaceStatus, QrStatus, SignInResult } from "./authPort";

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

  /** Face sign-in needs the server to decide, so without one it is simply off. */
  async signInWithFace(): Promise<SignInResult> {
    return { ok: false, error: "Face sign-in needs the backend — sign in with your username" };
  }
  async faceInfo(): Promise<FaceInfo> {
    return { available: false, modelVersion: "" };
  }
  async faceChallenge(): Promise<{ nonce: string }> {
    throw new Error("Face sign-in needs the backend");
  }
  async myFaceStatus(): Promise<OwnFaceStatus> {
    return { available: false, blockedBecause: null, defaultPassword: false, registered: false, modelVersion: "", noticeVersion: "", devices: [] };
  }
  async registerMyFace(): Promise<{ deviceId: string }> {
    throw new Error("Face sign-in needs the backend");
  }
  async removeMyFace(): Promise<void> {}
  async forgetMyFaceDevice(): Promise<void> {}
  async faceRegistered(): Promise<FaceRegisteredRow[]> {
    return [];
  }
  async removeFaceOf(): Promise<void> {}
  async registerFaceFor(): Promise<{ deviceId: string }> {
    throw new Error("Face sign-in needs the backend");
  }

  /** A person's own card, same shape as the admin view of it. */
  async myQrStatus(): Promise<QrStatus> {
    return { hasCredential: false, issuedAt: null, lastUsedAt: null, canShow: false };
  }

  async issueMyQr(): Promise<IssuedCard> {
    throw new Error("Issuing your own card needs the backend");
  }

  async viewMyQr(): Promise<IssuedCard | null> {
    return null;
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
  /** The demo data has no dates of birth to ask for. */
  async confirmBirth(): Promise<SignInResult> {
    return { ok: false, error: "Invalid username or password" };
  }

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
      canShow: Boolean(user?.qrCode),
    };
  }

  async viewQr(userId: string): Promise<IssuedCard | null> {
    const snap = await adapter.load();
    const user = snap.users.find((u) => u.id === userId);
    if (!user?.qrCode) return null;
    return { credentialId: userId, payload: user.qrCode, cardCode: "", issuedAt: new Date().toISOString() };
  }

  async issueQr(userId: string): Promise<IssuedCard> {
    const snap = await adapter.load();
    const payload = `CTSDEV1:${userId}`;
    await adapter.save({
      users: snap.users.map((u) => (u.id === userId ? { ...u, qrCode: payload } : u)),
    });
    return { credentialId: userId, payload, cardCode: "", issuedAt: new Date().toISOString() };
  }

  async revokeQr(userId: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      users: snap.users.map((u) => (u.id === userId ? { ...u, qrCode: undefined } : u)),
    });
  }
}

export const mockAuthPort = new MockAuthPort();
