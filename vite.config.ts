import { defineConfig } from "vite-plus"

export default defineConfig({
  pack: {
    entry: ["src/index.ts", "src/compiler.ts"],
    format: "esm",
    platform: "node",
    target: "node24",
    dts: true,
    clean: true,
  },
  fmt: {
    semi: false,
    arrowParens: "avoid",
    ignorePatterns: ["examples/machine.json"],
    overrides: [{ files: ["README.md"], options: { embeddedLanguageFormatting: "off" } }],
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    // This file asserts inferred types by declaring aliases with generic constraints.
    overrides: [{ files: ["test/types.ts"], rules: { "no-unused-vars": "off" } }],
  },
  run: {
    tasks: {
      build: { command: "vp pack", cache: false },
      typecheck: { command: "vp check --no-fmt --no-lint", cache: false },
      check: { command: "vp check", cache: false },
      test: { command: "vp test run", dependsOn: ["typecheck", "build"], cache: false },
      demo: { command: "node examples/compile.ts", dependsOn: ["build"], cache: false },
      pack: { command: "pnpm pack", dependsOn: ["build"], cache: false },
    },
  },
})
