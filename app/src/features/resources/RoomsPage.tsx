import { useMemo } from "react";
import { useStore } from "../../store/store";
import type { Room } from "../../domain/types";

export function RoomsPage() {
  const { snap, activeTimetable, saveEntity, permitted } = useStore();
  const usage = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of Object.values(activeTimetable?.cells ?? {}))
      if (c.subjectId && c.roomId) m.set(c.roomId, (m.get(c.roomId) ?? 0) + 1);
    return m;
  }, [activeTimetable]);
  if (!snap) return null;
  const canEdit = permitted("resources.manage");

  const patch = (id: string, p: Partial<Room>) =>
    saveEntity("rooms", snap.rooms.map((r) => (r.id === id ? { ...r, ...p } : r)),
      "resources.room", `Updated room ${id}`);

  return (
    <div className="page scroll">
      <h1>Rooms</h1>
      <p className="lede">
        A shared room can hold more than one class at once — that is how Kallam Hall takes the whole year
        for assembly without the room-clash rule firing.
      </p>

      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Room</th><th>Type</th><th>Capacity</th><th>Shared</th><th>Periods used</th></tr></thead>
          <tbody>
            {snap.rooms.map((r) => (
              <tr key={r.id}>
                <td className="name">{r.name}</td>
                <td>
                  <select className="input" style={{ width: 120 }} disabled={!canEdit} value={r.kind}
                          onChange={(e) => patch(r.id, { kind: e.target.value as Room["kind"] })}>
                    <option value="room">Room</option><option value="lab">Lab</option><option value="hall">Hall</option>
                  </select>
                </td>
                <td>
                  <input className="input mono" type="number" min={1} max={500} style={{ width: 82 }}
                         disabled={!canEdit} value={r.capacity}
                         onChange={(e) => patch(r.id, { capacity: Number(e.target.value) })} />
                </td>
                <td>
                  <label className="check" style={{ margin: 0 }}>
                    <input type="checkbox" checked={r.shared} disabled={!canEdit}
                           onChange={(e) => patch(r.id, { shared: e.target.checked })} />
                  </label>
                </td>
                <td className="mono">{usage.get(r.id) ?? 0} / 30</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
