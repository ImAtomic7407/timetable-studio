import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { Stream } from "../../../domain/types";
import type { StreamPort } from "./streamPort";

export class MockStreamPort implements StreamPort {
  async list(): Promise<Stream[]> {
    const snap = await adapter.load();
    return snap.streams;
  }

  async create(input: Omit<Stream, "id">): Promise<Stream> {
    const newStream: Stream = {
      ...input,
      id: uid("st"),
    };
    const snap = await adapter.load();
    await adapter.save({ streams: [...snap.streams, newStream] });
    return newStream;
  }

  async update(id: string, patch: Partial<Stream>): Promise<Stream> {
    const snap = await adapter.load();
    const existing = snap.streams.find((s) => s.id === id);
    if (!existing) throw new Error(`Stream with id ${id} not found`);
    const updated: Stream = { ...existing, ...patch };
    await adapter.save({
      streams: snap.streams.map((s) => (s.id === id ? updated : s)),
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      streams: snap.streams.filter((s) => s.id !== id),
    });
  }
}

export const mockStreamPort = new MockStreamPort();
