import type { Permission } from "./types";

/** Each permission in the words the college uses, for the table of what a role may do. */
export const permissionText: Record<Permission, string> = {
  "grid.edit": "Change slots in a draft timetable",
  "grid.lock": "Lock and unlock slots",
  "timetable.read": "See timetables",
  "timetable.manage": "Start, copy and delete timetables",
  "timetable.publish": "Publish a timetable",
  "people.manage": "Add and change teachers",
  "curriculum.manage": "Change streams, classes and subjects",
  "resources.manage": "Change rooms",
  "rules.manage": "Change the timetable rules",
  "users.manage": "Add accounts, change roles, reset passwords",
  "audit.view": "Read the audit log",
  "impersonate": "View the app as someone else",
  "logs.view": "Read the system log",
  "leave.approve": "Answer leave requests",
  "leave.request": "Ask for leave",
  "students.manage": "Add and change students",
  "students.view": "See the students",
  "students.accounts": "Student sign-ins: cards, passwords, view as",
  "students.contacts": "See students' phone, email, parents' numbers, blood group, address",
  "students.settings": "Add, change, order and archive student fields and clubs",
  "students.memberships": "Confirm, decline and end a student's club or membership",
  "material.view": "See all study material",
};
