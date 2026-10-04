/**
 * Real sessions against the API. The token this gets back is the only thing that
 * decides what the person may do for the rest of the visit — the app asks the
 * backend who they are and what they hold, and believes the answer.
 */
import { apiRequest, apiPublic, setToken, getToken, SessionExpiredError } from "../../api/apiClient";
import type { AuthPort, QrStatus, SignInResult } from "./authPort";
import { toAppUser, toAppPermissions, type BackendLoginResult, type BackendSafeUser } from "./authMap";

type BackendMe = { user: BackendSafeUser; permissions: string[] };

function accept(res: BackendLoginResult): SignInResult {
  setToken(res.token);
  return {
    ok: true,
    user: toAppUser(res.user),
    mustChange: false, // TODO(wiring): the backend has no must-change-password flag yet.
    permissions: toAppPermissions(res.permissions),
  };
}

export class HttpAuthPort implements AuthPort {
  async signInWithPassword(username: string, password: string): Promise<SignInResult> {
    try {
      return accept(await apiPublic<BackendLoginResult>("/api/auth/login", { username, password }));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Invalid username or password" };
    }
  }

  async signInWithQr(code: string): Promise<SignInResult> {
    try {
      return accept(await apiPublic<BackendLoginResult>("/api/auth/qr-login", { code }));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "That code was not recognised" };
    }
  }

  /** A stored token is only a claim; `/me` is what settles it. */
  async restore(): Promise<SignInResult | null> {
    if (!getToken()) return null;
    try {
      const me = await apiRequest<BackendMe>("/api/auth/me");
      return {
        ok: true,
        user: toAppUser(me.user),
        mustChange: false,
        permissions: toAppPermissions(me.permissions),
      };
    } catch (err) {
      if (err instanceof SessionExpiredError) return null;
      throw err;
    }
  }

  async signOut(): Promise<void> {
    try {
      await apiRequest<void>("/api/auth/logout", { method: "POST" });
    } catch {
      // Already gone as far as the server is concerned; drop it locally anyway.
    } finally {
      setToken(null);
    }
  }

  myQrStatus(): Promise<QrStatus> {
    return apiRequest<QrStatus>("/api/auth/me/qr");
  }

  issueMyQr(): Promise<{ payload: string }> {
    return apiRequest<{ payload: string }>("/api/auth/me/qr", { method: "POST" });
  }

  getQrStatus(userId: string): Promise<QrStatus> {
    return apiRequest<QrStatus>(`/api/users/${userId}/qr`);
  }

  issueQr(userId: string): Promise<{ payload: string; cardCode?: string }> {
    return apiRequest<{ payload: string; cardCode?: string }>(`/api/users/${userId}/qr`, { method: "POST" });
  }

  revokeQr(userId: string): Promise<void> {
    return apiRequest<void>(`/api/users/${userId}/qr`, { method: "DELETE" });
  }
}

export const httpAuthPort = new HttpAuthPort();
