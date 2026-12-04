import type { Permission, User } from "../../../domain/types";

export type SignInResult =
  | { ok: true; user: User; mustChange: boolean; permissions: Permission[]; serverKeys?: string[]; markKey?: string }
  | { ok: false; error: string; birth?: BirthAsk; unreachable?: boolean };

/** The server holds this sign-in until the student gives their date of birth (a new phone). */
export type BirthAsk = { challenge: string; name: string };

/** Asked by the phone app: check the date of birth even on a phone the server knows. */
export type SignInOptions = { birthCheck?: boolean };

export type QrStatus = {
  hasCredential: boolean;
  issuedAt: string | null;
  lastUsedAt: string | null;
  /** False for a card made before cards could be shown again: only a new card can be put in front of someone. */
  canShow: boolean;
};

/** What the server needs to decide a face sign-in. The browser made every number from the camera; no picture is in it. */
export type FaceLoginRequest = {
  nonce: string;
  modelVersion: string;
  dtype: "f32";
  /** 3 to 5 face templates, base64. */
  templates: string[];
  /** One entry per computer-key this browser holds, each signing this very try. */
  attempts: { deviceId: string; signature: string }[];
};

export type FaceInfo = { available: boolean; modelVersion: string };

export type OwnFaceStatus = {
  available: boolean;
  /** Why this account cannot use face sign-in, or null. */
  blockedBecause: string | null;
  /** The password is still the handed-out one; a new one is needed first. */
  defaultPassword: boolean;
  registered: boolean;
  modelVersion: string;
  noticeVersion: string;
  devices: { id: string; label: string; createdAt: string; lastUsedAt: string | null }[];
};

export type FaceRegisterRequest = {
  password: string;
  modelVersion: string;
  dtype: "f32";
  templates: string[];
  quality: number;
  noticeVersion: string;
  consent: true;
  deviceLabel: string;
  publicKey: string;
};

/** An administrator scanning a person's face: their own password, and the person's (typed by the person). */
/** The developer setting someone's face: only the developer's own password. */
export type FaceRegisterForRequest = Omit<FaceRegisterRequest, "password"> & { adminPassword: string };

export type FaceRegisteredRow = { userId: string; devices: number; registeredAt: string };
/** The card as it was issued: what the QR holds, and the short code printed under it. */
export type IssuedCard = { credentialId: string; payload: string; cardCode: string; issuedAt: string | null };

export interface AuthPort {
  signInWithPassword(username: string, password: string, opts?: SignInOptions): Promise<SignInResult>;
  signInWithQr(code: string, opts?: SignInOptions): Promise<SignInResult>;
  /** Second step of a sign-in held for the date of birth. */
  confirmBirth(challenge: string, birthDate: string): Promise<SignInResult>;
  signInWithFace(req: FaceLoginRequest): Promise<SignInResult>;
  faceInfo(): Promise<FaceInfo>;
  faceChallenge(): Promise<{ nonce: string }>;
  myFaceStatus(): Promise<OwnFaceStatus>;
  registerMyFace(req: FaceRegisterRequest): Promise<{ deviceId: string }>;
  removeMyFace(): Promise<void>;
  forgetMyFaceDevice(deviceId: string): Promise<void>;
  /** Who has face sign-in set up (Users page). */
  faceRegistered(): Promise<FaceRegisteredRow[]>;
  removeFaceOf(userId: string): Promise<void>;
  /** Scan a person's face for their account, with them there (Users page). */
  registerFaceFor(userId: string, req: FaceRegisterForRequest): Promise<{ deviceId: string }>;
  /** Pick up an existing session on reload. `null` when there is none. */
  restore(): Promise<SignInResult | null>;
  signOut(): Promise<void>;
  /** The signed-in person's own card — everyone can see and replace their own. */
  myQrStatus(): Promise<QrStatus>;
  issueMyQr(): Promise<IssuedCard>;
  /** The card already issued, so a lost printout never needs a new one. `null` when there is none to show. */
  viewMyQr(): Promise<IssuedCard | null>;
  getQrStatus(userId: string): Promise<QrStatus>;
  viewQr(userId: string): Promise<IssuedCard | null>;
  issueQr(userId: string): Promise<IssuedCard>;
  revokeQr(userId: string): Promise<void>;
}
