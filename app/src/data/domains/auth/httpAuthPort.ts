/**
 * Real sessions against the API. The token this gets back is the only thing that
 * decides what the person may do for the rest of the visit — the app asks the
 * backend who they are and what they hold, and believes the answer.
 */
import { apiRequest, apiPublic, apiPublicGet, setToken, getToken, SessionExpiredError, BackendUnreachableError } from "../../api/apiClient";
import type {
  AuthPort,
  FaceInfo,
  FaceLoginRequest,
  FaceRegisteredRow,
  FaceRegisterForRequest,
  FaceRegisterRequest,
  IssuedCard,
  OwnFaceStatus,
  QrStatus,
  SignInOptions,
  SignInResult,
} from "./authPort";
import { toAppUser, toAppPermissions, type BackendLoginResult, type BackendSafeUser } from "./authMap";

type BackendMe = { user: BackendSafeUser; permissions: string[] };

function accept(res: BackendLoginResult): SignInResult {
  setToken(res.token);
  return {
    ok: true,
    user: toAppUser(res.user),
    mustChange: Boolean(res.user.mustChangePassword),
    permissions: toAppPermissions(res.permissions),
    serverKeys: res.permissions,
    ...(res.markKey && { markKey: res.markKey }),
  };
}

type BackendBirthAsk = { needsBirthDate: true; challenge: string; name: string };
type Reply = BackendLoginResult | BackendBirthAsk;

/** A good reply signs in; a held one asks for the date of birth. No session exists until that is answered. */
function acceptOrAsk(res: Reply): SignInResult {
  if ("needsBirthDate" in res) return { ok: false, error: "", birth: { challenge: res.challenge, name: res.name } };
  return accept(res);
}

function failed(err: unknown, fallback: string): SignInResult {
  if (err instanceof BackendUnreachableError) return { ok: false, error: "Couldn't sign in just now. Try again in a moment.", unreachable: true };
  return { ok: false, error: err instanceof Error ? err.message : fallback };
}

export class HttpAuthPort implements AuthPort {
  async signInWithPassword(username: string, password: string, opts?: SignInOptions): Promise<SignInResult> {
    try {
      return acceptOrAsk(await apiPublic<Reply>("/api/auth/login", { username, password, ...(opts?.birthCheck ? { birthCheck: true } : {}) }));
    } catch (err) {
      return failed(err, "Invalid username or password");
    }
  }

  async signInWithQr(code: string, opts?: SignInOptions): Promise<SignInResult> {
    try {
      return acceptOrAsk(await apiPublic<Reply>("/api/auth/qr-login", { code, ...(opts?.birthCheck ? { birthCheck: true } : {}) }));
    } catch (err) {
      return failed(err, "That code was not recognised");
    }
  }

  async confirmBirth(challenge: string, birthDate: string): Promise<SignInResult> {
    try {
      return accept(await apiPublic<BackendLoginResult>("/api/auth/confirm-birth", { challenge, birthDate }));
    } catch (err) {
      return failed(err, "Invalid username or password");
    }
  }

  async signInWithFace(req: FaceLoginRequest): Promise<SignInResult> {
    try {
      return accept(await apiPublic<BackendLoginResult>("/api/auth/face-login", req));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "That face was not recognised" };
    }
  }

  faceInfo(): Promise<FaceInfo> {
    return apiPublicGet<FaceInfo>("/api/auth/face/info");
  }

  faceChallenge(): Promise<{ nonce: string }> {
    return apiPublic<{ nonce: string }>("/api/auth/face/challenge", {});
  }

  myFaceStatus(): Promise<OwnFaceStatus> {
    return apiRequest<OwnFaceStatus>("/api/auth/me/face");
  }

  registerMyFace(req: FaceRegisterRequest): Promise<{ deviceId: string }> {
    return apiRequest<{ deviceId: string }>("/api/auth/me/face", { method: "PUT", body: JSON.stringify(req) });
  }

  removeMyFace(): Promise<void> {
    return apiRequest<void>("/api/auth/me/face", { method: "DELETE" });
  }

  forgetMyFaceDevice(deviceId: string): Promise<void> {
    return apiRequest<void>(`/api/auth/me/face/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
  }

  faceRegistered(): Promise<FaceRegisteredRow[]> {
    return apiRequest<FaceRegisteredRow[]>("/api/users/face-login");
  }

  removeFaceOf(userId: string): Promise<void> {
    return apiRequest<void>(`/api/users/${userId}/face`, { method: "DELETE" });
  }

  registerFaceFor(userId: string, req: FaceRegisterForRequest): Promise<{ deviceId: string }> {
    return apiRequest<{ deviceId: string }>(`/api/users/${userId}/face`, { method: "PUT", body: JSON.stringify(req) });
  }

  /** A stored token is only a claim; `/me` is what settles it. */
  async restore(): Promise<SignInResult | null> {
    if (!getToken()) return null;
    try {
      const me = await apiRequest<BackendMe>("/api/auth/me");
      return {
        ok: true,
        user: toAppUser(me.user),
        mustChange: Boolean(me.user.mustChangePassword),
        permissions: toAppPermissions(me.permissions),
        serverKeys: me.permissions,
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

  issueMyQr(): Promise<IssuedCard> {
    return apiRequest<IssuedCard>("/api/auth/me/qr", { method: "POST" });
  }

  viewMyQr(): Promise<IssuedCard | null> {
    return apiRequest<{ card: IssuedCard | null }>("/api/auth/me/qr/card").then((r) => r.card);
  }

  getQrStatus(userId: string): Promise<QrStatus> {
    return apiRequest<QrStatus>(`/api/users/${userId}/qr`);
  }

  viewQr(userId: string): Promise<IssuedCard | null> {
    return apiRequest<{ card: IssuedCard | null }>(`/api/users/${userId}/qr/card`).then((r) => r.card);
  }

  issueQr(userId: string): Promise<IssuedCard> {
    return apiRequest<IssuedCard>(`/api/users/${userId}/qr`, { method: "POST" });
  }

  revokeQr(userId: string): Promise<void> {
    return apiRequest<void>(`/api/users/${userId}/qr`, { method: "DELETE" });
  }
}

export const httpAuthPort = new HttpAuthPort();
