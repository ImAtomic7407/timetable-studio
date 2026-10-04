import { adapter } from "../../adapter";
import { uid } from "../../adapter/mockAdapter";
import type { Substitution } from "../../../domain/types";
import type { SubstitutionPort } from "./substitutionPort";

/**
 * Substitutions stay a manual workflow for now, so this port keeps them in the
 * local snapshot. Named for where the data actually lives — flagging
 * `substitutions` changes nothing until the registrar's backend endpoints exist.
 * TODO(wiring): backend substitution endpoints are intentionally deferred.
 */
export class SnapshotSubstitutionPort implements SubstitutionPort {
  async list(): Promise<Substitution[]> {
    const snap = await adapter.load();
    return snap.substitutions;
  }

  async create(input: Omit<Substitution, "id">): Promise<Substitution> {
    const newSubstitution: Substitution = {
      ...input,
      id: uid("sub"),
    };
    const snap = await adapter.load();
    await adapter.save({ substitutions: [...snap.substitutions, newSubstitution] });
    return newSubstitution;
  }

  async update(id: string, patch: Partial<Substitution>): Promise<Substitution> {
    const snap = await adapter.load();
    const existing = snap.substitutions.find((s) => s.id === id);
    if (!existing) throw new Error(`Substitution with id ${id} not found`);
    const updated: Substitution = { ...existing, ...patch };
    await adapter.save({
      substitutions: snap.substitutions.map((s) => (s.id === id ? updated : s)),
    });
    return updated;
  }

  async remove(id: string): Promise<void> {
    const snap = await adapter.load();
    await adapter.save({
      substitutions: snap.substitutions.filter((s) => s.id !== id),
    });
  }
}

export const snapshotSubstitutionPort = new SnapshotSubstitutionPort();
