import type { Subject } from "../../../domain/types";

export interface SubjectPort {
  list(): Promise<Subject[]>;
  create(input: Omit<Subject, "id">): Promise<Subject>;
  update(id: string, patch: Partial<Subject>): Promise<Subject>;
  remove(id: string): Promise<void>;
}
