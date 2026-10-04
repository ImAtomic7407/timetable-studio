import type { Teacher } from "../../../domain/types";

export interface TeacherPort {
  list(): Promise<Teacher[]>;
  create(input: Omit<Teacher, "id">): Promise<Teacher>;
  update(id: string, patch: Partial<Teacher>): Promise<Teacher>;
  remove(id: string): Promise<void>;
}
