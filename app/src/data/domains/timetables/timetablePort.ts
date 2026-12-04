import type { Cell, CellKey, Timetable, TimetableConfig, VariationRequest } from "../../../domain/types";

/** One way the generator could rearrange the periods that were picked. */
export type VariationOption = {
  seed: number;
  outcome: string;
  changes: Record<CellKey, Cell>;
  changedCount: number;
  hardRulesBroken: number;
  diagnostics: string[];
};

export type VariationResult = {
  timetableId: string;
  version: number;
  movableKeys: CellKey[];
  options: VariationOption[];
  refusal: string | null;
};

/** Where a new draft takes its grid and its setup from; null means "none". */
export type TimetableCreateInput = {
  name: string;
  note: string;
  fromId: string | null;
  configFromId: string | null;
  /** Start from the whole college (every stream) instead of the BCA school; replaces both sources above. */
  wholeCollege?: boolean;
};

/**
 * Timetables on the server. Every write carries the version the caller last saw,
 * so two people editing the same draft can never silently overwrite each other.
 */
export interface TimetablePort {
  /** Every timetable this account may read, complete with grid and setup. */
  list(): Promise<Timetable[]>;
  get(id: string): Promise<Timetable>;
  create(input: TimetableCreateInput): Promise<Timetable>;
  rename(id: string, name: string): Promise<Timetable>;
  patchCells(id: string, version: number, changes: Record<CellKey, Cell>): Promise<{ version: number; updatedAt: string }>;
  patchConfig(id: string, version: number, config: Partial<TimetableConfig>): Promise<{ version: number; config: TimetableConfig }>;
  duplicate(id: string, name: string): Promise<Timetable>;
  importConfig(id: string, sourceId: string): Promise<Timetable>;
  finalize(id: string): Promise<Timetable>;
  reopen(id: string): Promise<Timetable>;
  publish(id: string): Promise<Timetable>;
  remove(id: string): Promise<void>;
  /** Rebuilds every unlocked slot; resolves with the timetable as generation left it. */
  generate(id: string): Promise<Timetable>;
  /** Other ways to arrange the periods that were picked. Saves nothing. */
  variations(id: string, req: VariationRequest & { count?: number }): Promise<VariationResult>;
}
