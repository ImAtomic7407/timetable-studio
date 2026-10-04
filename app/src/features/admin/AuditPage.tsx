import { useStore } from "../../store/store";

export function AuditPage() {
  const { snap } = useStore();
  if (!snap) return null;
  return (
    <div className="page scroll">
      <h1>Audit log</h1>
      <p className="lede">Every write, in order. Actions taken while impersonating name both people.</p>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>
            {snap.audit.map((a) => (
              <tr key={a.id}>
                <td className="mono muted" style={{ whiteSpace: "nowrap" }}>{new Date(a.at).toLocaleString()}</td>
                <td className="name">
                  {a.actor}
                  {a.onBehalfOf && <span className="muted"> as {a.onBehalfOf}</span>}
                </td>
                <td className="mono">{a.action}</td>
                <td>{a.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
