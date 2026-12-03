import { ForbiddenError } from "./errors";

export const ROLES = ["owner", "manager", "reception", "staff"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  reception: "Receptionist",
  staff: "Stylist / therapist",
};

export type Permission =
  | "diary.view_all"
  | "diary.manage_all"
  | "diary.manage_own"
  | "customers.view"
  | "customers.manage"
  | "customers.export"
  | "customers.delete"
  | "staff.view"
  | "staff.manage"
  | "services.manage"
  | "payments.take"
  | "payments.refund"
  | "reports.view"
  | "settings.manage"
  | "billing.manage"
  | "team.manage";

const ALL: Permission[] = [
  "diary.view_all", "diary.manage_all", "diary.manage_own", "customers.view", "customers.manage",
  "customers.export", "customers.delete", "staff.view", "staff.manage", "services.manage",
  "payments.take", "payments.refund", "reports.view", "settings.manage", "billing.manage", "team.manage",
];

const MATRIX: Record<Role, Permission[]> = {
  owner: ALL,
  manager: ALL.filter((p) => p !== "billing.manage" && p !== "customers.delete"),
  reception: ["diary.view_all", "diary.manage_all", "diary.manage_own", "customers.view", "customers.manage", "staff.view", "payments.take"],
  staff: ["diary.view_all", "diary.manage_own", "customers.view", "staff.view", "payments.take"],
};

export function can(role: Role, p: Permission) {
  return MATRIX[role]?.includes(p) ?? false;
}

export function assertCan(role: Role, p: Permission) {
  if (!can(role, p)) throw new ForbiddenError();
}

export function permissionsFor(role: Role) {
  return MATRIX[role];
}
