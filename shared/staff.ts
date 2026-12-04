import { z } from "zod";
import { ROLES, type Role } from "./roles";

/** Staff (login account) schemas shared by the admin UI and the API. */

const fullName = z.string().trim().min(1, "Required").max(80, "At most 80 characters");
const phone = z
  .string()
  .trim()
  .max(20, "At most 20 characters")
  .regex(/^[0-9+\-\s()]*$/, "Digits, spaces, + - ( ) only");
const password = z.string().min(6, "At least 6 characters").max(72, "At most 72 characters");

/** A username (e.g. "ramesh") or an email address. */
export const loginId = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "At least 3 characters")
  .max(80, "At most 80 characters")
  .refine(
    (v) => (v.includes("@") ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) : /^[a-z0-9._-]+$/.test(v)),
    "Use letters, numbers, . _ - (or a full email address)",
  );

export const staffCreateInput = z.object({
  fullName,
  login: loginId,
  phone: phone.default(""),
  role: z.enum(ROLES),
  /** Empty → the server generates a password and returns it once. */
  password: z.union([password, z.literal("")]).default(""),
});
export type StaffCreateInput = z.input<typeof staffCreateInput>;

export const staffUpdateSchema = z
  .object({
    fullName: fullName.optional(),
    phone: phone.optional(),
    role: z.enum(ROLES).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type StaffUpdateInput = z.input<typeof staffUpdateSchema>;

export const passwordResetInput = z.object({ password: z.union([password, z.literal("")]).default("") });

export interface StaffMember {
  id: string;
  /** Username, or the email for email logins. */
  login: string;
  fullName: string;
  phone: string;
  role: Role;
  active: boolean;
  createdAt: string;
  lastSignInAt: string | null;
}

/** 12-character password from an unambiguous alphabet (no 0/O, 1/l/I). */
export function generatePassword(random: (n: number) => Uint8Array): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = random(12);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
