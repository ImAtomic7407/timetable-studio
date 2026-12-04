import { BLOOD_GROUPS, type DetailKey, type StudentDetails } from "../../data/api/students";
import { phoneText, todayIso } from "./classes";

/** What the boxes hold: phones written with the space, the date as YYYY-MM-DD, a blank is "". */
export type DetailsDraft = Record<DetailKey, string>;

/** The earliest date of birth the server takes (`EARLIEST_BIRTH` in `studentDetails.ts`). */
const EARLIEST_BIRTH = "1940-01-01";

export function detailsDraft(d: StudentDetails | null): DetailsDraft {
  return {
    fatherName: d?.fatherName ?? "", dateOfBirth: d?.dateOfBirth ?? "",
    phone: phoneText(d?.phone), email: d?.email ?? "", fatherPhone: phoneText(d?.fatherPhone), motherPhone: phoneText(d?.motherPhone),
    bloodGroup: d?.bloodGroup ?? "", address: d?.address ?? "",
  };
}

/** The student's own details, for those who may see them (`students.contacts`). */
export function DetailsFieldset({ d, off, onChange }: { d: DetailsDraft; off: boolean; onChange: (key: DetailKey, value: string) => void }) {
  const text = (key: DetailKey) => (e: { target: { value: string } }) => onChange(key, e.target.value);
  return (
    <fieldset className="form-group">
      <legend>Details</legend>
      <div className="form-grid">
        <label className="field"><span>Father's name</span>
          <input autoComplete="off" maxLength={120} disabled={off} placeholder="Full name" value={d.fatherName} onChange={text("fatherName")} />
        </label>
        <label className="field"><span>Date of birth</span>
          <input type="date" min={EARLIEST_BIRTH} max={todayIso()} disabled={off} value={d.dateOfBirth} onChange={text("dateOfBirth")} />
        </label>
        <label className="field"><span>Student's phone</span>
          <input type="tel" inputMode="tel" autoComplete="off" maxLength={20} disabled={off} placeholder="98765 43210" value={d.phone} onChange={text("phone")} />
        </label>
        <label className="field"><span>Email</span>
          <input type="email" autoComplete="off" maxLength={120} disabled={off} placeholder="name@example.com" value={d.email} onChange={text("email")} />
        </label>
        <label className="field"><span>Father's phone</span>
          <input type="tel" inputMode="tel" autoComplete="off" maxLength={20} disabled={off} value={d.fatherPhone} onChange={text("fatherPhone")} />
        </label>
        <label className="field"><span>Mother's phone</span>
          <input type="tel" inputMode="tel" autoComplete="off" maxLength={20} disabled={off} value={d.motherPhone} onChange={text("motherPhone")} />
        </label>
        <label className="field"><span>Blood group</span>
          <select disabled={off} value={d.bloodGroup} onChange={text("bloodGroup")}>
            <option value="">Not known</option>
            {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
      </div>
      <label className="field"><span>Address</span>
        <textarea rows={3} maxLength={400} disabled={off} value={d.address} onChange={text("address")} />
      </label>
    </fieldset>
  );
}
