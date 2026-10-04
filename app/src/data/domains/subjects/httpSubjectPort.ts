import { apiRequest } from "../../api/apiClient";
import type { Subject } from "../../../domain/types";
import type { SubjectPort } from "./subjectPort";
import {
  toAppSubject,
  toCreateBody,
  toUpdateBody,
  type BackendSubjectDTO,
} from "./subjectMap";

export class HttpSubjectPort implements SubjectPort {
  async list(): Promise<Subject[]> {
    const dtos = await apiRequest<BackendSubjectDTO[]>("/api/subjects");
    return dtos.map(toAppSubject);
  }

  async create(input: Omit<Subject, "id">): Promise<Subject> {
    const body = toCreateBody(input);
    const dto = await apiRequest<BackendSubjectDTO>("/api/subjects", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return toAppSubject(dto);
  }

  async update(id: string, patch: Partial<Subject>): Promise<Subject> {
    const body = toUpdateBody(patch);
    const dto = await apiRequest<BackendSubjectDTO>(`/api/subjects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return toAppSubject(dto);
  }

  async remove(id: string): Promise<void> {
    await apiRequest<void>(`/api/subjects/${id}`, {
      method: "DELETE",
    });
  }
}

export const httpSubjectPort = new HttpSubjectPort();
