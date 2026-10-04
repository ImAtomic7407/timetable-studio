import { apiRequest } from "../../data/api/apiClient";
import type { Day } from "../../domain/types";
import type { NeedsCover } from "./attendanceApi";

/** Mirrors backend/src/services/cover.ts. */
export type CoverWeights = {
  /** Already teaches this class. */
  teachesClass: number;
  /** Has a light day. */
  workload: number;
  /** Teaches the same subject. */
  sameSubject: number;
  /** Teaches in the same stream. */
  sameStream: number;
  /** A day this many periods long counts as full. */
  heavyAt: number;
};

export type CoverSuggestion = {
  teacherId: string;
  name: string;
  score: number;
  teachesClass: boolean;
  sameSubject: boolean;
  sameStream: boolean;
  periodsToday: number;
  heavy: boolean;
  department: string;
};

/** A teacher who cannot take this class, and why. */
export type CoverUnavailable = { teacherId: string; name: string; department: string; why: string };

export type CoverItem = NeedsCover & {
  cover: {
    id: string; teacherKey: string; teacherName: string;
    /** The covering teacher asked to be let off; `answer` is "keep" once the office said no. */
    declined: { note: string; at: string; answer: "keep" | null } | null;
  } | null;
  /** The best few teachers marked in and free, best first. */
  suggestions: CoverSuggestion[];
  /** Every other teacher marked in and free, best first. */
  more: CoverSuggestion[];
  /** Everyone else, with the reason they cannot. */
  unavailable: CoverUnavailable[];
};

export type CoverGridCell = { sectionId: string; period: number; subject: string; teacherName: string };

export type ReleasedCover = {
  id: string;
  period: number;
  sectionId: string;
  sectionName: string;
  absentName: string;
  coverName: string;
  reason: "arrived" | "taken_back" | "replaced" | "declined" | "away" | string;
  releasedAt: string;
};

export type CoverDay = {
  date: string;
  isToday: boolean;
  weekday: Day | null;
  timetable: { id: string; name: string } | null;
  weights: CoverWeights;
  items: CoverItem[];
  released: ReleasedCover[];
  /** The day's periods, classes and lessons, for the grid layout. */
  grid: {
    periods: { n: number; start: string; end: string }[];
    lunchAfter: number;
    sections: { id: string; name: string }[];
    cells: CoverGridCell[];
  };
};

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

export const coverApi = {
  day: (date?: string) => apiRequest<CoverDay>(`/api/cover/day${date ? `?date=${date}` : ""}`),
  assign: (input: { date: string; period: number; sectionId: string; teacherKey: string }) =>
    apiRequest<CoverDay>("/api/cover/assign", json("POST", input)),
  takeBack: (id: string) => apiRequest<CoverDay>(`/api/cover/assign/${encodeURIComponent(id)}`, { method: "DELETE" }),
  settings: () => apiRequest<CoverWeights>("/api/cover/settings"),
  saveSettings: (change: Partial<CoverWeights> & { reset?: boolean }) =>
    apiRequest<CoverWeights>("/api/cover/settings", json("PUT", change)),
};
