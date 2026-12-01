import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Folder boundaries (see docs/ARCHITECTURE.md → "Code structure"):
 *   frontend/  UI only. May use shared/. Server Components may call the
 *              backend Data Access Layer (@/backend/auth/dal) — nothing else
 *              from backend/.
 *   backend/   Server only. May use shared/. Never imports frontend/.
 *   shared/    Pure TypeScript used by both sides: no Firebase SDKs, no
 *              React, no frontend/backend imports.
 *   app/       Next.js routing only: thin files that point into the above.
 */
const boundaries = [
  {
    files: ["frontend/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "firebase-admin", message: "firebase-admin is backend-only." }],
          patterns: [
            {
              regex: "^@/backend/(?!auth/dal$)",
              message: "frontend/ may only use the backend Data Access Layer (@/backend/auth/dal). Call the API instead.",
            },
            { group: ["firebase-admin/*"], message: "firebase-admin is backend-only." },
            { group: ["@/app/*"], message: "Don't import from app/ — it only holds routes." },
          ],
        },
      ],
    },
  },
  {
    files: ["backend/**/*.{ts,tsx,mts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@/frontend/*"], message: "backend/ must not import frontend code." },
            { group: ["@/app/*"], message: "Don't import from app/ — it only holds routes." },
            { group: ["firebase/*"], message: "Use firebase-admin on the server, not the browser SDK." },
          ],
        },
      ],
    },
  },
  {
    files: ["shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "react", message: "shared/ must stay framework-free." },
            { name: "firebase-admin", message: "shared/ must not depend on Firebase SDKs." },
          ],
          patterns: [
            { group: ["@/frontend/*", "@/backend/*", "@/app/*"], message: "shared/ must not import frontend, backend or app code." },
            { group: ["firebase/*", "firebase-admin/*", "next/*"], message: "shared/ must not depend on Firebase or Next.js." },
          ],
        },
      ],
    },
  },
  {
    // Tests may cross boundaries to set up fixtures (e.g. route tests).
    files: ["**/*.test.ts", "**/*.int.test.ts"],
    rules: { "no-restricted-imports": "off" },
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...boundaries,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
