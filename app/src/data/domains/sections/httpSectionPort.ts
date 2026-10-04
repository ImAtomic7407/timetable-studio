import { apiRequest } from "../../api/apiClient";
import type { Section } from "../../../domain/types";
import type { SectionPort } from "./sectionPort";
import {
  toAppSection,
  toCreateBody,
  toUpdateBody,
  type BackendSectionDTO,
} from "./sectionMap";

export class HttpSectionPort implements SectionPort {
  async list(): Promise<Section[]> {
    const dtos = await apiRequest<BackendSectionDTO[]>("/api/sections");
    return dtos.map(toAppSection);
  }

  async create(input: Omit<Section, "id">): Promise<Section> {
    const body = toCreateBody(input);
    const dto = await apiRequest<BackendSectionDTO>("/api/sections", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return toAppSection(dto);
  }

  async update(id: string, patch: Partial<Section>): Promise<Section> {
    const body = toUpdateBody(patch);
    const dto = await apiRequest<BackendSectionDTO>(`/api/sections/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return toAppSection(dto);
  }

  async remove(id: string): Promise<void> {
    await apiRequest<void>(`/api/sections/${id}`, {
      method: "DELETE",
    });
  }
}

export const httpSectionPort = new HttpSectionPort();
