import { StudentStatus } from "@prisma/client";
import { prisma } from "../db/client.js";
import { publishedClassNames } from "./classCatalog.js";
import { ForbiddenError } from "./errors.js";
import { cached } from "../cache/index.js";

/** Who a student's sign-in is: the student and their current class. Nothing takes a student id from a request. */

export type Me = {
  id: string;
  /** The student's own sign-in. */
  userId: string;
  name: string;
  rollNo: string;
  sectionId: string;
  streamId: string;
  streamName: string;
  year: number;
  letter: string;
  classId: string | null;
  className: string;
};

export async function whoAmI(userId: string): Promise<Me> {
  // Cached per sign-in; the status checks below still run on every request.
  const acct = await cached(`student:who:${userId}`, () => prisma.studentAccount.findUnique({
    where: { userId },
    select: {
      student: {
        select: {
          id: true, name: true, rollNo: true, status: true, sectionId: true,
          section: { select: { yearNumber: true, label: true, streamId: true, stream: { select: { name: true, code: true } } } },
        },
      },
    },
  }));
  const s = acct?.student;
  if (!s) throw new ForbiddenError("This sign-in is not a student's");
  if (s.status !== StudentStatus.ACTIVE) throw new ForbiddenError("This student is no longer studying here");
  const c = (await publishedClassNames()).get(s.sectionId);
  return {
    id: s.id, userId, name: s.name, rollNo: s.rollNo, sectionId: s.sectionId,
    streamId: s.section.streamId, streamName: s.section.stream.name,
    year: s.section.yearNumber, letter: s.section.label,
    classId: c?.classId ?? null, className: c?.className ?? `${s.section.stream.code} ${s.section.yearNumber} ${s.section.label}`,
  };
}
