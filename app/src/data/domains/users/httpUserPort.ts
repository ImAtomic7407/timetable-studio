import { apiRequest } from "../../api/apiClient";
import type { User } from "../../../domain/types";
import type { UserPort } from "./userPort";
import {
  toAppUser, toCreateBody, toUpdateBody,
  type BackendRole, type BackendSafeUser,
} from "./userMap";

export class HttpUserPort implements UserPort {
  /** Roles change rarely; one fetch per session is enough to translate them. */
  private roles: BackendRole[] | null = null;

  private async roleList(): Promise<BackendRole[]> {
    if (!this.roles) this.roles = await apiRequest<BackendRole[]>("/api/roles");
    return this.roles;
  }

  async list(): Promise<User[]> {
    const dtos = await apiRequest<BackendSafeUser[]>("/api/users");
    return dtos.map(toAppUser);
  }

  async create(input: Omit<User, "id">): Promise<User> {
    const dto = await apiRequest<BackendSafeUser>("/api/users", {
      method: "POST",
      body: JSON.stringify(toCreateBody(input, await this.roleList())),
    });
    return toAppUser(dto);
  }

  async update(id: string, patch: Partial<User>): Promise<User> {
    const dto = await apiRequest<BackendSafeUser>(`/api/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(toUpdateBody(patch, await this.roleList())),
    });
    return toAppUser(dto);
  }

  /** Accounts are deactivated, never deleted — the audit trail must keep pointing at them. */
  async remove(id: string): Promise<void> {
    await apiRequest<BackendSafeUser>(`/api/users/${id}/deactivate`, { method: "POST" });
  }
}

export const httpUserPort = new HttpUserPort();
