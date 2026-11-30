import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/** @type {import("eslint").Linter.Config[]} */
const config = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      ".open-next/**",
      ".wrangler/**",
      "tests/.tmp/**",
      "dist/**",
      "coverage/**",
      "next-env.d.ts",
      "worker-configuration.d.ts",
    ],
  },
];

export default config;
