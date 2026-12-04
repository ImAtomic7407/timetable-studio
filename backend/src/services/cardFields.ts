import { formatValue } from "@core";
import { prisma } from "../db/client.js";
import { cached } from "../cache/index.js";
import { activeFields, asDef, storedOf, type FieldOut } from "./studentFields.js";

/** One line on the student's own card: the field's label and the answer as the office shows it. */
export type CardField = { label: string; value: string };

/**
 * The details the office put on the student's card (Students > Settings > "On the
 * student's card"), in settings order, only those with an answer. The date of birth
 * is never one of them: a new phone asks for it (birthCheck.ts), so it stays off
 * the card even if the flag were set by hand.
 *
 * `showPrivate` is false while a staff member views as the student without the
 * contact-details permission: private fields and every built-in detail (they are
 * the student's contact details) are then left out.
 */
export async function cardFields(studentId: string, showPrivate: boolean): Promise<CardField[]> {
  return cached(`portal:cardFields:${studentId}:${showPrivate ? "all" : "open"}`, async () => {
    const fields = (await activeFields()).filter((f) => f.onCard && f.builtIn !== "dateOfBirth" && (showPrivate || !hidden(f)));
    if (!fields.length) return [];
    const builtIns = fields.some((f) => f.builtIn);
    const customIds = fields.filter((f) => !f.builtIn && f.kind !== "MEMBERSHIP").map((f) => f.id);
    const clubIds = fields.filter((f) => !f.builtIn && f.kind === "MEMBERSHIP").map((f) => f.id);
    const [student, values, clubs] = await Promise.all([
      builtIns
        ? prisma.student.findUnique({ where: { id: studentId }, select: { phone: true, email: true, fatherPhone: true, motherPhone: true, bloodGroup: true, address: true, fatherName: true } })
        : null,
      customIds.length ? prisma.studentFieldValue.findMany({ where: { studentId, fieldId: { in: customIds } } }) : [],
      clubIds.length ? prisma.membership.findMany({ where: { studentId, fieldId: { in: clubIds }, state: "CONFIRMED" }, select: { fieldId: true, optionId: true } }) : [],
    ]);
    const valueOf = new Map(values.map((v) => [v.fieldId, v]));
    const out: CardField[] = [];
    for (const f of fields) {
      let stored;
      if (f.builtIn) stored = f.builtIn === "dateOfBirth" ? null : (student?.[f.builtIn] ?? null);
      else if (f.kind === "MEMBERSHIP") stored = clubs.filter((c) => c.fieldId === f.id).map((c) => c.optionId);
      else {
        const v = valueOf.get(f.id);
        stored = v ? storedOf(f.kind, v) : null;
      }
      const value = formatValue(asDef(f), stored);
      if (value) out.push({ label: f.label, value });
    }
    return out;
  });
}

/** Kept from staff who view as the student without contact details. */
const hidden = (f: FieldOut) => f.private || f.builtIn !== null;
