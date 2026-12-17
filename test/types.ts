import { ask, match, run, series, type Machine, type InputOf, type OutputOf } from "xmachina"

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T
type View<T> = { [K in keyof T]: T[K] }

const diff = run(async () => "patch")
type NoRequirements = Expect<Equal<InputOf<typeof diff>, unknown>>
type Diff = Expect<Equal<OutputOf<typeof diff>, string>>
const acceptsExtra: Machine<{ foo: number }, string> = diff

type Patch = { diff: string }
const scan = series(s =>
  s
    .step(
      "size",
      run(({ diff }) => diff.length),
    )
    .step(
      "summary",
      ask(({ size }) => size.toFixed()),
    ),
) satisfies Machine<Patch>
type Required = Expect<Equal<InputOf<typeof scan>, Patch>>
type OnlyContributions = Expect<
  Equal<View<OutputOf<typeof scan>>, { size: number; summary: string }>
>
// @ts-expect-error missing required input
series(s => s.step("scan", scan))
series(s =>
  s
    .step(
      "diff",
      run(() => 123),
    )
    // @ts-expect-error wrong input type
    .step("scan", scan),
)
// @ts-expect-error required input cannot be erased
const noInput: Machine = scan
// @ts-expect-error duplicate
series(s => s.step("diff", diff).step("diff", diff))
// @ts-expect-error input key already bound
const shadow = series(s => s.step("diff", diff)) satisfies Machine<Patch>
series(s =>
  s
    .step(
      "y",
      // @ts-expect-error future key
      run(ctx => String(ctx.z)),
    )
    .step(
      "z",
      run(() => 1),
    ),
)
const choose = series(s =>
  s
    .step("diff", diff)
    .step(
      "size",
      match(ctx => (ctx.diff.length ? "large" : "empty"), {
        large: run(ctx => ctx.diff.length),
        empty: ask(() => "reason"),
      }),
    )
    .step(
      "report",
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

const inline = series(s =>
  s.step("diff", diff).return(
    series(s =>
      s
        .step(
          "count",
          run(ctx => ctx.diff.length),
        )
        .return(run(ctx => ctx.count.toFixed())),
    ),
  ),
)
type Private = Expect<Equal<OutputOf<typeof inline>, string>>
// @ts-expect-error return ends a series
series(s => s.return(diff).step("x", diff))
const annotated = run(({ diff }: Patch) => diff.length)
type Annotated = Expect<Equal<InputOf<typeof annotated>, Patch>>
