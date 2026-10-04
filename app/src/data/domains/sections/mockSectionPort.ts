import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { Section } from "../../../domain/types";
import type { SectionPort } from "./sectionPort";

export class MockSectionPort implements SectionPort {
  async list(): Promise<Section[]> {
    const snap = await adapter.load();
    return snap.sections;
  }

  async create(input: Omit<Section, "id">): Promise<Section> {
    const newSection: Section = {
      ...input,
      id: uid("sec"),
    };
    const snap = await adapter.load();
    await adapter.save({ sections: [...snap.sections, newSection] });
    return newSection;
  }

  async update(id: string, patch: Partial<Section>): Promise<Section> {
    const snap = await adapter.load();
    const existing = snap.sections.find((s) => s.id === id);
    if (!existing) throw new Error(`Section with id ${id} not found`);
    const updated: Section = { ...existing, ...patch };
    await adapter.save({
      sections: snap.sections.map((s) => (s.id === id ? updated : s)),
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    await adapter.save({
      sections: (await adapter.load()).sections.filter((s) => s.id !== id),
    });
  }
}

export const mockSectionPort = new MockSectionPort();
