import type { User } from "../../../domain/types";

/**
 * The account list behind the Users & roles page. Same four verbs as every other
 * domain, so the store's save path treats it like any other list.
 */
export interface UserPort {
  list(): Promise<User[]>;
  create(input: Omit<User, "id">): Promise<User>;
  update(id: string, patch: Partial<User>): Promise<User>;
  remove(id: string): Promise<void>;
}
