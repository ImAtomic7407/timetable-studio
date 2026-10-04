import { apiRequest } from "../../api/apiClient";
import type { Stream } from "../../../domain/types";
import type { StreamPort } from "./streamPort";
import {
  toAppStream,
  toCreateBody,
  toUpdateBody,
  type BackendStreamDTO,
} from "./streamMap";

export class HttpStreamPort implements StreamPort {
  async list(): Promise<Stream[]> {
    const dtos = await apiRequest<BackendStreamDTO[]>("/api/streams");
    return dtos.map(toAppStream);
  }

  async create(input: Omit<Stream, "id">): Promise<Stream> {
    const body = toCreateBody(input);
    const dto = await apiRequest<BackendStreamDTO>("/api/streams", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return toAppStream(dto);
  }

  async update(id: string, patch: Partial<Stream>): Promise<Stream> {
    const body = toUpdateBody(patch);
    const dto = await apiRequest<BackendStreamDTO>(`/api/streams/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return toAppStream(dto);
  }

  async remove(id: string): Promise<void> {
    await apiRequest<void>(`/api/streams/${id}`, {
      method: "DELETE",
    });
  }
}

export const httpStreamPort = new HttpStreamPort();
