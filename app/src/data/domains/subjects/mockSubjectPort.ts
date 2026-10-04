import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { Subject } from "../../../domain/types";
import type { SubjectPort } from "./subjectPort";

export class MockSubjectPort implements SubjectPort {
  async list(): Promise<Subject[]> {
    const snap = await adapter.load();
    return snap.subjects;
  }

  async create(input: Omit<Subject, "id">): Promise<Subject> {
    const newSubject: Subject = {
      ...input,
      id: uid("sb"),
    };
    const snap = await adapter.load();
    await adapter.save({ subjects: [...snap.subjects, newSubject] });
    return newSubject;
  }

  async update(id: string, patch: Partial<Subject>): Promise<Subject> {
    const snap = await adapter.load();
    const existing = snap.subjects.find((s) => s.id === id);
    if (!existing) throw new Error(`Subject with id ${id} not found`);
    const updated: Subject = { ...existing, ...patch };
    await adapter.save({
      subjects: snap.subjects.map((s) => (s.id === id ? updated : s)),
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      subjects: snap.subjects.filter((s) => s.id !== id),
    });
  }
}

export const mockSubjectPort = new MockSubjectPort();
