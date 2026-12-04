import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Folder boundaries (see docs/ARCHITECTURE.md → "Code structure"):
 *   frontend/  UI only. May use shared/. Server Components may call the
 *              backend Data Access Layer (@/backend/auth/dal) — nothing else
 *              from backend/.
 *   backend/   Server only. May use shared/. Never imports frontend/.
 *   shared/    Pure TypeScript used by both sides: no Supabase client, no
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
          patterns: [
            {
              regex: "^@/backend/(?!auth/dal$)",
              message: "frontend/ may only use the backend Data Access Layer (@/backend/auth/dal). Call the API instead.",
            },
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
            { group: ["@supabase/ssr/dist/*browser*"], message: "Use the server client in backend/." },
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
            { name: "@supabase/supabase-js", message: "shared/ must not depend on the Supabase client." },
            { name: "@supabase/ssr", message: "shared/ must not depend on the Supabase client." },
          ],
          patterns: [
            { group: ["@/frontend/*", "@/backend/*", "@/app/*"], message: "shared/ must not import frontend, backend or app code." },
            { group: ["next/*"], message: "shared/ must not depend on Next.js." },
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
