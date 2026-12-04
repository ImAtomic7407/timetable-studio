import { useState } from "react";
import { apiRequest } from "../../data/api/apiClient";
import { useLive } from "../../data/api/live";
import { isBackendDomain } from "../../data/domains/registry";
import { actionLabel, describe, stamp, stampFull, type AuditRow } from "./auditText";
import { PagedEnd } from "./PagedEnd";
import { StaleLine } from "./StaleLine";
import { PAGE, usePaged } from "./usePaged";
import { sizeText } from "../files/picked";
import type { FileOut } from "../files/types";

/** One shared post, as the office list gets it: every file with its own name and size. */
export type Shared = {
  id: string; title: string; note: string; files: FileOut[]; classIds: string[];
  ownerName: string; classNames: string[]; createdAt: string; updatedAt: string;
};

function When({ iso }: { iso: string }) {
  return <time className="stamp" dateTime={iso} title={stampFull(iso)}>{stamp(iso)}</time>;
}

/**
 * Every file teachers have shared, for the developer and the registrar: who put
 * it there and for which classes, and the history — who shared, changed or
 * deleted what, and for whom. Read only: nothing here changes any file. Both
 * lists fill a page at a time.
 */
export function StudyMaterialPage() {
  return isBackendDomain("users") ? <ServerMaterial /> : (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Study material</h1>
          <p className="lede">Sign in on the college server to see this.</p>
        </div>
      </div>
    </div>
  );
}

function ServerMaterial() {
  const [tab, setTab] = useState<"now" | "history">("now");
  const [stale, setStale] = useState(false);
  // Bumping the round starts both lists again from the top.
  const [round, setRound] = useState(0);
  useLive(["materials"], () => setStale(true));

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Study material</h1>
        </div>
        <div className="page-head-tools">
          <div className="segmented" role="group" aria-label="Show">
            <button aria-pressed={tab === "now"} onClick={() => setTab("now")}>Shared now</button>
            <button aria-pressed={tab === "history"} onClick={() => setTab("history")}>History</button>
          </div>
        </div>
      </div>
      {stale && <StaleLine what="The study material" onReload={() => { setStale(false); setRound((r) => r + 1); }} />}
      {tab === "now" ? <Now key={`now${round}`} /> : <History key={`history${round}`} />}
    </div>
  );
}

function Now() {
  const list = usePaged<Shared>((before) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (before) q.set("before", before);
    return apiRequest<Shared[]>(`/api/material-overview?${q}`);
  }, []);
  return (
    <>
      <SharedTable items={list.items} />
      <PagedEnd list={list} nothing="No study material has been shared yet." />
    </>
  );
}

/** What is shared now: a post with several files says how many and names each of them. */
export function SharedTable({ items }: { items: Shared[] }) {
  return (
    <div className="table-wrap">
      <table className="data stacked shared-table">
        <thead><tr><th>Name</th><th>File</th><th>Shared by</th><th>For</th><th>Last changed</th></tr></thead>
        <tbody>
          {items.map((m) => (
            <tr key={m.id}>
              <td className="name wrap">{m.title}{m.note && <span className="sub">{m.note}</span>}</td>
              <td className="wrap">
                {m.files.length === 1 ? m.files[0].name : `${m.files.length} files`}
                <span className="sub">
                  {m.files.length === 1
                    ? sizeText(m.files[0].sizeBytes)
                    : m.files.map((f) => f.name).join(" · ")}
                </span>
              </td>
              <td data-label="Shared by">{m.ownerName}</td>
              <td className="wrap" data-label="For">{m.classNames.join(", ")}</td>
              <td><When iso={m.updatedAt} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function History() {
  const list = usePaged<AuditRow>((before) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (before) q.set("before", before);
    return apiRequest<AuditRow[]>(`/api/material-overview/history?${q}`);
  }, []);
  return (
    <>
      <div className="table-wrap">
        <table className="data stacked audit-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
          <tbody>
            {list.items.map((a) => (
              <tr key={a.id}>
                <td><When iso={a.createdAt} /></td>
                <td className="name">{a.actorName ?? "Removed account"}</td>
                <td>{actionLabel(a.action)}</td>
                <td className="wrap">{describe(a.action, a.detail)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PagedEnd list={list} nothing="Nothing has been shared, changed or deleted yet." />
    </>
  );
}
