import { type TimetableStatus } from "@core";

export function canEditCells(status: TimetableStatus): boolean {
  return status === "draft" || status === "finalized";
}

export function canEditConfig(status: TimetableStatus): boolean {
  return status === "draft";
}

export function canGenerate(status: TimetableStatus): boolean {
  return status === "draft";
}

export function canFinalize(status: TimetableStatus): boolean {
  return status === "draft";
}

export function canReopen(status: TimetableStatus): boolean {
  return status === "finalized";
}

export function canPublish(status: TimetableStatus): boolean {
  return status === "finalized";
}

export function canDelete(status: TimetableStatus): boolean {
  return status !== "published";
}
