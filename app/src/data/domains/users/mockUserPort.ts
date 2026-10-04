import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { User } from "../../../domain/types";
import type { UserPort } from "./userPort";

export class MockUserPort implements UserPort {
  async list(): Promise<User[]> {
    return (await adapter.load()).users;
  }

  async create(input: Omit<User, "id">): Promise<User> {
    const snap = await adapter.load();
    const user: User = { ...input, id: uid("u") };
    await adapter.save({ users: [...snap.users, user] });
    return user;
  }

  async update(id: string, patch: Partial<User>): Promise<User> {
    const snap = await adapter.load();
    const existing = snap.users.find((u) => u.id === id);
    if (!existing) throw new Error(`No user with id ${id}`);
    const updated = { ...existing, ...patch };
    await adapter.save({ users: snap.users.map((u) => (u.id === id ? updated : u)) });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({ users: snap.users.filter((u) => u.id !== id) });
  }
}

export const mockUserPort = new MockUserPort();
