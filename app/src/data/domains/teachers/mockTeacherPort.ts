import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { Teacher } from "../../../domain/types";
import type { TeacherPort } from "./teacherPort";

export class MockTeacherPort implements TeacherPort {
  async list(): Promise<Teacher[]> {
    const snap = await adapter.load();
    return snap.teachers;
  }

  async create(input: Omit<Teacher, "id">): Promise<Teacher> {
    const newTeacher: Teacher = {
      ...input,
      id: uid("t"),
    };
    const snap = await adapter.load();
    await adapter.save({ teachers: [...snap.teachers, newTeacher] });
    return newTeacher;
  }

  async update(id: string, patch: Partial<Teacher>): Promise<Teacher> {
    const snap = await adapter.load();
    const existing = snap.teachers.find((t) => t.id === id);
    if (!existing) {
      throw new Error(`Teacher with id ${id} not found`);
    }
    const updated: Teacher = { ...existing, ...patch };
    await adapter.save({
      teachers: snap.teachers.map((t) => (t.id === id ? updated : t)),
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      teachers: snap.teachers.filter((t) => t.id !== id),
    });
  }
}

export const mockTeacherPort = new MockTeacherPort();
