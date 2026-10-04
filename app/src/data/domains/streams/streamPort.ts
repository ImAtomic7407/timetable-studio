import type { Stream } from "../../../domain/types";

export interface StreamPort {
  list(): Promise<Stream[]>;
  create(input: Omit<Stream, "id">): Promise<Stream>;
  update(id: string, patch: Partial<Stream>): Promise<Stream>;
  remove(id: string): Promise<void>;
}
