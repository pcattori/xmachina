import {
  ask,
  match,
  loop,
  parallel,
  run,
  series,
  type Machine,
  type InputOf,
  type OutputOf,
} from "xmachina"
import { nested } from "../examples/nested.ts"
import { review } from "../examples/review.ts"

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T
type View<T> = { [K in keyof T]: T[K] }

type ReviewCheck = Expect<
  Equal<
    View<OutputOf<typeof review>>,
    {
      diff: string
      checks: { security: string; tests: { passed: boolean } }
      revision: { patch: string; notes: string }
      publish: string
    }
  >
>

const diff = run(async () => "patch")
type NoRequirements = Expect<Equal<InputOf<typeof diff>, unknown>>
type Diff = Expect<Equal<OutputOf<typeof diff>, string>>
const acceptsExtra: Machine<{ foo: number }, string> = diff

type Patch = { diff: string }
const scan = series(s =>
  s
    .step("size")(run(({ diff }) => diff.length))
    .step("summary")(ask(({ size }) => size.toFixed())),
) satisfies Machine<Patch>
type Required = Expect<Equal<InputOf<typeof scan>, Patch>>
type OnlyContributions = Expect<
  Equal<View<OutputOf<typeof scan>>, { size: number; summary: string }>
>
const independent = parallel({
  tests: run(({ diff }) => diff.length),
  security: ask(({ diff }) => diff.toUpperCase()),
}) satisfies Machine<Patch>
type Inferred = Expect<Equal<OutputOf<typeof independent>, { tests: number; security: string }>>

const long = series(s =>
  s
    .step("diff")(diff)
    .step("scan")(scan)
    .step("checks")(independent)
    .step("one")(run(({ scan }) => scan.size))
    .step("two")(run(({ one }) => one.toFixed()))
    .step("three")(run(({ two }) => two.trim()))
    .step("four")(run(({ three, checks }) => three + checks.security))
    .step("five")(run(({ four, diff }) => four.length + diff.length)),
)
type Long = Expect<Equal<OutputOf<typeof long>["five"], number>>

const wide = series(s =>
  s
    .step("diff")(diff)
    .step("wide")(
      parallel({
        a: run(({ diff }) => diff.trim()),
        b: run(({ diff }) => diff.length),
        c: ask(({ diff }) => diff),
        d: scan,
        e: run(({ diff }) => Boolean(diff)),
        f: independent,
      }),
    )
    .step("report")(run(({ wide }) => wide.d.summary + wide.b.toFixed() + wide.f.security)),
)
type Wide = Expect<Equal<OutputOf<typeof wide>["report"], string>>

// @ts-expect-error missing required input
series(s => s.step("scan")(scan))
series(s =>
  s
    .step("diff")(run(() => 123))
    // @ts-expect-error wrong input type
    .step("scan")(scan),
)
// @ts-expect-error required input cannot be erased
const noInput: Machine = scan
// @ts-expect-error duplicate
series(s => s.step("diff")(diff).step("diff")(diff))
// @ts-expect-error input key already bound
const shadow = series(s => s.step("diff")(diff)) satisfies Machine<Patch>
series(s =>
  s
    .step("y")(
      // @ts-expect-error future key
      run(ctx => String(ctx.z)),
    )
    .step("z")(run(() => 1)),
)
series(s =>
  s.step("result")(review).step("report")(
    run(ctx => {
      // @ts-expect-error security is nested in checks
      void ctx.result.security
      // @ts-expect-error revision.patch stays private to revision
      void ctx.result.patch
    }),
  ),
)
series(s =>
  s
    .step("diff")(diff)
    .step("checks")(
      parallel({
        left: run(ctx => ctx.diff.length),
        // @ts-expect-error no sibling access
        right: ask(ctx => ctx.left.toString()),
      }),
    )
    .step("count")(
    run(ctx => {
      // @ts-expect-error prior keys are read-only
      ctx.diff = "bad"
      return ctx.diff.length
    }),
  ),
)

const choose = series(s =>
  s
    .step("diff")(diff)
    .step("size")(
      match(ctx => (ctx.diff.length ? "large" : "empty"), {
        large: run(ctx => ctx.diff.length),
        empty: ask(() => "reason"),
      }),
    )
    .step("report")(
    run(ctx => {
      // @ts-expect-error raw result requires narrowing
      ctx.size.trim()
      return typeof ctx.size === "number" ? ctx.size.toFixed() : ctx.size.trim()
    }),
  ),
)
type Report = Expect<Equal<OutputOf<typeof choose>["report"], string>>
type Size = Expect<Equal<OutputOf<typeof choose>["size"], number | string>>
const decide = (): "yes" | "no" => "yes"
// @ts-expect-error missing case
match(decide, { yes: diff })
// @ts-expect-error extra case
match(decide, { yes: diff, no: diff, typo: diff })
// @ts-expect-error unbounded decision
match((): string => "yes", { yes: diff })

const settings = { initial: () => 0, limit: 3 }
// @ts-expect-error cannot fall through
loop("count", settings)(count => count.step("result")(diff))
loop(
  "count",
  settings,
)(count =>
  count.return(
    match(decide, {
      yes: count.break(),
      // @ts-expect-error wrong iteration type
      no: count.continue(() => "bad"),
    }),
  ),
)
const simple = loop(
  "count",
  settings,
)(count =>
  count.return(
    match(decide, {
      yes: count.break(),
      no: count.continue(),
    }),
  ),
)
type Simple = Expect<Equal<OutputOf<typeof simple>, number>>
type Outer = Expect<Equal<OutputOf<typeof nested>["revision"], string | boolean>>
// Without an initial value the label starts undefined
const counter = loop("last", { limit: 3 })(last =>
  last
    .step("next")(run(ctx => (ctx.last ?? 0) + 1))
    .return(
      match(decide, {
        yes: last.break(ctx => ctx.next),
        no: last.continue(() => undefined),
      }),
    ),
)
type Counter = Expect<Equal<OutputOf<typeof counter>, number>>
series(s =>
  s
    .step("diff")(diff)
    // @ts-expect-error a label must be fresh
    .step("again")(loop("diff", settings))(again => again.return(again.break())),
)
// @ts-expect-error a step binds a machine or a loop
series(s => s.step("x")(42))
const inline = series(s =>
  s
    .step("diff")(diff)
    .return(
      series(s =>
        s
          .step("count")(run(ctx => ctx.diff.length))
          .return(run(ctx => ctx.count.toFixed())),
      ),
    ),
)
type Private = Expect<Equal<OutputOf<typeof inline>, string>>
// @ts-expect-error return ends a series
series(s => s.return(diff).step("x")(diff))
// @ts-expect-error the parallel branch requires diff
series(s => s.step("wrapped")(parallel({ scan })))
// @ts-expect-error no implicit access to a later key in a parallel atom
series(s => s.step("wrapped")(parallel({ a: run(ctx => ctx.missing) })))
const annotated = run(({ diff }: Patch) => diff.length)
type Annotated = Expect<Equal<InputOf<typeof annotated>, Patch>>
