import type { Section } from "../../../domain/types";

export interface SectionPort {
  list(): Promise<Section[]>;
  create(input: Omit<Section, "id">): Promise<Section>;
  update(id: string, patch: Partial<Section>): Promise<Section>;
  remove(id: string): Promise<void>;
}
