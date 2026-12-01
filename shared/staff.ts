import { z } from "zod";
import { ROLES, type Role } from "./roles";

/** Staff (user account) schemas shared by the admin UI and the API. */

const displayName = z.string().trim().min(1, "Required").max(80, "At most 80 characters");
const phone = z
  .string()
  .trim()
  .max(20, "At most 20 characters")
  .regex(/^[0-9+\-\s()]*$/, "Digits, spaces, + - ( ) only");
const password = z.string().min(8, "At least 8 characters").max(128, "At most 128 characters");

export const staffCreateInput = z.object({
  displayName,
  email: z.email("Enter a valid email").trim().toLowerCase(),
  phone,
  role: z.enum(ROLES),
  /** Empty → the server generates a strong password and returns it once. */
  password: z.union([password, z.literal("")]),
});
export type StaffCreateInput = z.input<typeof staffCreateInput>;

export const staffUpdateSchema = z
  .object({
    displayName: displayName.optional(),
    phone: phone.optional(),
    role: z.enum(ROLES).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const passwordResetInput = z.object({ password: z.union([password, z.literal("")]) });

export interface StaffMember {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  role: Role;
  active: boolean;
  createdAt: number | null;
  lastLoginAt: number | null;
}

/** 14-character password from an unambiguous alphabet (no 0/O, 1/l/I). */
export function generatePassword(random: (n: number) => Uint8Array): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = random(14);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
