# X Machina

Compose typed agent workflows and compile them into serializable state machines.
Start with [the review workflow](examples/review.ts) and its [compiled graph](examples/machine.json).
The [nested loop example](examples/nested.ts) shows how an inner loop can restart an outer one.

## Development

Use Node 24+ and pnpm 12.23.0. Run `pnpm install --frozen-lockfile` to install dependencies.
[Vite+](https://viteplus.dev/) tasks are defined in [vite.config.ts](vite.config.ts).
Use `pnpm vp run` to list them, or `vp run` if you have the global CLI.

| Command                 | What it does                                                      |
| ----------------------- | ----------------------------------------------------------------- |
| `pnpm vp run typecheck` | Run Vite+ type checks on the library, examples, tests and config  |
| `pnpm vp run check`     | Check formatting, lint rules and types                            |
| `pnpm vp run build`     | Bundle ESM and declarations into `dist/`                          |
| `pnpm vp run test`      | Type-check, build and run the Vitest suite                        |
| `pnpm vp run demo`      | Build, print the review graph and rewrite `examples/machine.json` |
| `pnpm vp run pack`      | Build and create a local package tarball                          |

Use [`xmachina`](src/index.ts) to author workflows and
[`xmachina/compiler`](src/compiler.ts) to compile and inspect them.
Review the snapshot diff after running the demo.

## Bind a value or return it

```ts
import { ask, parallel, run, series, type Machine } from "xmachina"

const checks = series(s =>
  s
    .step("size")(run(ctx => ctx.diff.length))
    .return(ask(ctx => `Summarize this ${ctx.size}-character patch: ${ctx.diff}`)),
) satisfies Machine<{ diff: string }>

const workflow = series(s =>
  s
    .step("diff")(run(async () => "example diff"))
    .step("checks")(
      parallel({
        summary: checks,
        tests: run(ctx => ({ passed: ctx.diff.length > 0 })),
      }),
    )
    .return(run(ctx => ctx.checks.summary)),
)
```

Each machine has a TypeScript contract `Machine<Input, Output>`. Use `InputOf<M>`
and `OutputOf<M>` to inspect it. A machine accepting `unknown` can run in any
context. A machine requiring `{ diff: string }` accepts additional fields.
Extracted machines can use `satisfies Machine<Input>` to declare their requirements
and infer the result. Inline machines inherit the surrounding context.

- `run(fn)` contributes the awaited result. `ask(prompt)` contributes a string.
  Use `ask(schema, prompt)` with a JSON Schema-compatible Zod schema for a
  structured output and a schema on the agent state.
- `series(s => ...)` runs the builder during construction. Each `.step(name)(child)`
  binds the child's output under a fresh key in a new sequence. With no explicit
  return, the sequence exports its new fields. `.return(machine)` ends construction
  of that sequence and exports only the selected machine's result.
- `parallel({ ... })` gives all children the same input. Siblings cannot read each
  other's work. The join collects their outputs into one object.
- `match(selector, cases)` checks a finite string union against the case keys.
  The chosen branch supplies its value directly. The graph retains the labels.
  For data-dependent narrowing downstream, have the branches return tagged values.

## Loop handles

```ts
import { loop, match, run } from "xmachina"

const retry = loop("attempt", { initial: () => 1, limit: 3 })(attempt =>
  attempt
    .step("ok")(run(ctx => ctx.attempt >= 2))
    .return(
      match(ctx => (ctx.ok ? "done" : "retry"), {
        done: attempt.break(),
        retry: attempt.continue(ctx => ctx.attempt + 1),
      }),
    ),
)
```

`loop(label, { initial, limit })` takes the loop body in a second call. Inside a
sequence, pass the loop as the child and follow it with the body:
`.step("result")(loop("attempt", { ... }))(attempt => ...)`.

The label names the runtime value, `ctx.attempt`. The builder variable `attempt`
is a lexical handle. The initializer can read earlier steps. It runs once on
entry. Without an initializer, the value starts as `undefined`. A continue
targets the iteration check and skips the initializer. Exhausting the limit takes
the failure edge. The limit counts body entries.

- `handle.break(fn)` computes the result of that loop. `handle.break()` returns
  the current iteration value.
- `handle.continue(fn)` supplies the next iteration value, checked against the
  initial type. Omitting the function keeps the value.
- Both methods construct machines. Use them as the result of a sequence or as
  branches of a match. A nested loop can use an outer handle to leave or restart
  the outer loop. The compiler resolves handles by identity and rejects jumps
  across parallel boundaries.

## Compilation

```ts
import { compile, successors } from "xmachina/compiler"

const { machine, bindings } = compile(workflow)
const initial = machine.states[machine.initial]
if (initial) console.log(successors(initial))
```

`compile(workflow)` produces a version 3 JSON graph and an in-memory table of
bindings. State IDs such as `checks.tests` are global paths. Assignments such
as `tests` are local names. Initializers, actions, prompts, selectors and transfer
values remain opaque callbacks. Only builder callbacks run during construction.

Use `successors(state)` to explore structural edges. A fork starts every branch,
a match selects one, and loop exhaustion depends on an iteration counter.
Connectivity alone cannot establish which paths actual data will take.

This is a compiler prototype. Execution, replay, bundling and model checking are
out of scope. Input contracts are erased in JSON. Context is shallowly read-only.
Use distinct literal names for keys and active loop labels. Dynamic strings
lose type precision. Graph names allow letters, digits, underscores and hyphens.
