import { BACKEND_DOMAINS } from "../api/backendConfig";
import type { TeacherPort } from "./teachers/teacherPort";
import { httpTeacherPort } from "./teachers/httpTeacherPort";
import { mockTeacherPort } from "./teachers/mockTeacherPort";
import type { AuthPort } from "./auth/authPort";
import { httpAuthPort } from "./auth/httpAuthPort";
import { mockAuthPort } from "./auth/mockAuthPort";
import type { RoomPort } from "./rooms/roomPort";
import { httpRoomPort } from "./rooms/httpRoomPort";
import { mockRoomPort } from "./rooms/mockRoomPort";
import type { StreamPort } from "./streams/streamPort";
import { httpStreamPort } from "./streams/httpStreamPort";
import { mockStreamPort } from "./streams/mockStreamPort";
import type { SubjectPort } from "./subjects/subjectPort";
import { httpSubjectPort } from "./subjects/httpSubjectPort";
import { mockSubjectPort } from "./subjects/mockSubjectPort";
import type { SectionPort } from "./sections/sectionPort";
import { httpSectionPort } from "./sections/httpSectionPort";
import { mockSectionPort } from "./sections/mockSectionPort";
import type { TimetablePort } from "./timetables/timetablePort";
import { httpTimetablePort } from "./timetables/httpTimetablePort";
import type { UserPort } from "./users/userPort";
import { httpUserPort } from "./users/httpUserPort";
import { mockUserPort } from "./users/mockUserPort";
import type { RulePort } from "./rules/rulePort";
import { httpRulePort } from "./rules/httpRulePort";
import { mockRulePort } from "./rules/mockRulePort";
import type { SubstitutionPort } from "./substitutions/substitutionPort";
import { snapshotSubstitutionPort } from "./substitutions/snapshotSubstitutionPort";
import { mockSubstitutionPort } from "./substitutions/mockSubstitutionPort";

export function isBackendDomain(name: string): boolean {
  return BACKEND_DOMAINS.has(name);
}

export function getTeacherPort(): TeacherPort {
  return isBackendDomain("teachers") ? httpTeacherPort : mockTeacherPort;
}

export function getAuthPort(): AuthPort {
  return isBackendDomain("auth") ? httpAuthPort : mockAuthPort;
}

export function getRoomPort(): RoomPort {
  return isBackendDomain("rooms") ? httpRoomPort : mockRoomPort;
}

export function getStreamPort(): StreamPort {
  return isBackendDomain("streams") ? httpStreamPort : mockStreamPort;
}

export function getSubjectPort(): SubjectPort {
  return isBackendDomain("subjects") ? httpSubjectPort : mockSubjectPort;
}

export function getSectionPort(): SectionPort {
  return isBackendDomain("sections") ? httpSectionPort : mockSectionPort;
}

/**
 * Only asked for when `timetables` is a backend domain. Offline, timetables live
 * inside the local snapshot and the store writes them there directly.
 */
export function getTimetablePort(): TimetablePort {
  return httpTimetablePort;
}

/** No backend endpoints yet — both sides of the flag keep substitutions local. */
export function getSubstitutionPort(): SubstitutionPort {
  return isBackendDomain("substitutions") ? snapshotSubstitutionPort : mockSubstitutionPort;
}

/**
 * Accounts. Flag this on alongside `auth` so the Users page lists the same
 * people the backend authenticates — QR issue and revoke act on those ids.
 */
export function getUserPort(): UserPort {
  return isBackendDomain("users") ? httpUserPort : mockUserPort;
}

/**
 * The GLOBAL rule book. Flagged on, weights, notes and params come from — and
 * go back to — Postgres, and every browser that signs in sees the same book.
 * Off, the rules live in the local snapshot exactly as before.
 */
export function getRulePort(): RulePort {
  return isBackendDomain("rules") ? httpRulePort : mockRulePort;
}
