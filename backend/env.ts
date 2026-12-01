import "server-only";
import { z } from "zod";

const optionalString = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().optional(),
);

export const serverEnvSchema = z
  .object({
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: z.string().min(1),
    // Cloud Storage disabled: bucket env is optional.
    // NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: z.string().min(1),
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: optionalString,
    FIREBASE_CLIENT_EMAIL: optionalString,
    FIREBASE_PRIVATE_KEY: optionalString.transform((v) => v?.replace(/\\n/g, "\n")),
    SESSION_MAX_AGE_DAYS: z.preprocess(
      (v) => (v === "" || v === undefined ? 5 : Number(v)),
      z.number().int().min(1).max(14),
    ),
    /** Require a valid Firebase App Check token on every API request. */
    APP_CHECK_ENFORCE: z
      .preprocess((v) => (v === "" ? undefined : v), z.enum(["true", "false"]).optional())
      .transform((v) => v === "true"),
  })
  .refine((e) => Boolean(e.FIREBASE_CLIENT_EMAIL) === Boolean(e.FIREBASE_PRIVATE_KEY), {
    message: "FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must be set together",
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const result = serverEnvSchema.safeParse(process.env);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid server environment: ${detail}`);
  }
  cached = result.data;
  return cached;
}
