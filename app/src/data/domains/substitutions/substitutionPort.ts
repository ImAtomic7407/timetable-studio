import type { Substitution } from "../../../domain/types";

export interface SubstitutionPort {
  list(): Promise<Substitution[]>;
  create(input: Omit<Substitution, "id">): Promise<Substitution>;
  update(id: string, patch: Partial<Substitution>): Promise<Substitution>;
  remove(id: string): Promise<void>;
}
