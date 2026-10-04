import { apiRequest } from "../../api/apiClient";
import type { Teacher } from "../../../domain/types";
import type { TeacherPort } from "./teacherPort";
import {
  toAppTeacher,
  toCreateBody,
  toUpdateBody,
  type BackendTeacherDTO,
} from "./teacherMap";

export class HttpTeacherPort implements TeacherPort {
  async list(): Promise<Teacher[]> {
    // TODO(wiring): list endpoint has no relations; a per-teacher detail fetch is a later refinement.
    const dtos = await apiRequest<BackendTeacherDTO[]>("/api/teachers");
    return dtos.map(toAppTeacher);
  }

  async create(input: Omit<Teacher, "id">): Promise<Teacher> {
    const body = toCreateBody(input);
    const dto = await apiRequest<BackendTeacherDTO>("/api/teachers", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return toAppTeacher(dto);
  }

  async update(id: string, patch: Partial<Teacher>): Promise<Teacher> {
    const body = toUpdateBody(patch);
    const dto = await apiRequest<BackendTeacherDTO>(`/api/teachers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return toAppTeacher(dto);
  }

  async remove(id: string): Promise<void> {
    await apiRequest<void>(`/api/teachers/${id}`, {
      method: "DELETE",
    });
  }
}

export const httpTeacherPort = new HttpTeacherPort();
