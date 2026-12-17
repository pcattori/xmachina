import { test } from "vite-plus/test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { review } from "../examples/review.ts"
import { nested } from "../examples/nested.ts"
import { ask, loop, match, parallel, run, series, type Machine } from "xmachina"
import { compile, successors } from "xmachina/compiler"

test("machine round-trips without code and every callback has exactly one reference", () => {
  const { machine, bindings } = compile(review)
  assert.deepEqual(JSON.parse(JSON.stringify(machine)), machine)
  assert.deepEqual(
    machine,
    JSON.parse(readFileSync(new URL("../examples/machine.json", import.meta.url), "utf8")),
  )
  const refs: string[] = []
  for (const [id, state] of Object.entries(machine.states)) {
    if ("binding" in state) {
      assert.equal(state.binding, id)
      assert.equal(typeof bindings[id], "function")
      refs.push(id)
    }
    for (const target of successors(state)) assert.ok(machine.states[target], target)
  }
  assert.deepEqual(refs.sort(), Object.keys(bindings).sort())
  assert.deepEqual(
    Object.keys(machine.states)
      .filter(id => machine.states[id]?.kind === "ask")
      .sort(),
    ["checks.security", "revision.$return.rejected.patch", "revision.review"],
  )
  assert.match(
    JSON.stringify(machine.states["revision.review"]),
    /"enum":\["approved","rejected"\]/,
  )
})

test("parallel binds the joined object once under its step name", () => {
  const { initial, states } = compile(review).machine
  assert.equal(initial, "diff")
  const first = states[initial]
  assert.ok(first?.kind === "run")
  const fork = states[first.next]
  assert.ok(fork?.kind === "fork")
  assert.deepEqual(fork.branches, ["checks.security", "checks.tests"])
  for (const branch of fork.branches) {
    const child = states[branch]
    assert.ok(child?.kind === "ask" || child?.kind === "run")
    assert.equal(child.assign, branch.split(".")[1])
    assert.equal(child.next, fork.join)
  }
  assert.deepEqual(states[fork.join], { kind: "join", assign: "checks", next: "revision" })
})

test("approval breaks to publish and rejection retries without rerunning the initializer", () => {
  const { states } = compile(review).machine
  const revision = states.revision
  assert.ok(revision?.kind === "loop" && revision.variable === "draft")
  const check = states[revision.next]
  assert.ok(check?.kind === "check" && check.maxIterations === 3)
  assert.equal(states[check.exhausted]?.kind, "failed")
  const decision = states["revision.$return"]
  assert.ok(decision?.kind === "match")
  const approved = states[decision.cases.approved!]
  const retry = states["revision.$return.rejected.$return"]
  assert.ok(approved?.kind === "break" && approved.next === "publish")
  assert.ok(retry?.kind === "continue" && retry.next === revision.next)
  assert.deepEqual(
    Object.keys(states).filter(id => successors(states[id]!).includes("publish")),
    [decision.cases.approved],
  )
})

test("each handle targets its defining loop even across another loop", () => {
  const { states } = compile(nested).machine
  const inner = "revision.validation"
  const expected = [
    ["passed", "break", inner, "revision.$return"],
    ["flaky", "continue", inner, inner + ".$check"],
    ["revise", "continue", "revision", "revision.$check"],
    ["abort", "break", "revision", "report"],
  ]
  for (const [label, kind, loop, next] of expected) {
    const id = inner + ".$return." + label
    assert.deepEqual(states[id], { kind, loop, next, binding: id })
  }
})

test("a jump cannot bypass a parallel join", () => {
  const invalid = loop("attempt", { initial: () => 0, limit: 2 })(attempt =>
    attempt
      .step("group")(parallel({ a: attempt.continue(), b: run(() => 0) }))
      .return(attempt.break()),
  )
  assert.throws(() => compile(invalid), /parallel boundary/)
})

test("reusing a named series gives each instance separate bindings and scope", () => {
  const scan = series(s => s.step("length")(run(ctx => ctx.diff.length))) satisfies Machine<{
    diff: string
  }>
  const flow = series(s =>
    s
      .step("diff")(run(() => "patch"))
      .step("a")(scan)
      .step("b")(scan),
  )
  const {
    machine: { states },
    bindings,
  } = compile(flow)
  assert.deepEqual(states.a, { kind: "scope", next: "a.length" })
  assert.deepEqual(states["a.$collect"], { kind: "collect", assign: "a", next: "b" })
  assert.deepEqual(states["b.$collect"], { kind: "collect", assign: "b", next: "$done" })
  assert.equal(typeof bindings["a.length"], "function")
  assert.equal(bindings["a.length"], bindings["b.length"])
  assert.equal(compile(scan).machine.initial, "length")
})

test("match branches write plain results and compilation never runs callbacks", () => {
  const fail = (): string => {
    throw new Error("called while compiling")
  }
  const routed = series(s =>
    s
      .step("diff")(run(fail))
      .step("route")(
        match(
          (): "a" | "b" => {
            throw new Error("ran classifier")
          },
          { a: run(fail), b: ask(fail) },
        ),
      )
      .return(run(ctx => ctx.route.trim())),
  )
  const { states } = compile(routed).machine
  for (const key of ["route.a", "route.b"]) {
    const child = states[key]
    assert.ok(child?.kind === "ask" || child?.kind === "run")
    assert.equal(child.assign, "route")
    assert.equal(child.next, "$return")
  }
  const lazy = loop("seed", { initial: fail, limit: 1 })(seed => seed.return(seed.break()))
  assert.equal(compile(lazy).bindings.$result, fail)
})

test("nested return exports just its final value", () => {
  const workflow = series(s =>
    s.step("part")(
      series(child =>
        child
          .step("local")(run(() => 1))
          .return(run(ctx => ctx.local.toFixed())),
      ),
    ),
  )
  const { states } = compile(workflow).machine
  assert.deepEqual(states["part.$yield"], { kind: "return", assign: "part", next: "$done" })
  assert.deepEqual(states["part.$return"], {
    kind: "run",
    assign: "$result",
    binding: "part.$return",
    next: "part.$yield",
  })
})

test("validate dynamic names, empty groups and iteration limits", () => {
  const atom = run(() => 1)
  assert.equal(compile(atom).machine.initial, "$result")
  assert.throws(() => compile(series(s => s.step("x.y")(atom))), /Invalid name/)
  const dynamic: string = "tag"
  assert.throws(
    () => compile(series(s => s.step("tag")(atom).step(dynamic)(atom))),
    /Duplicate state/,
  )
  assert.throws(() => compile(parallel({})), /Empty parallel/)
  assert.throws(
    () => compile(loop("try", { initial: () => 0, limit: 0 })(t => t.return(t.break()))),
    /limit/,
  )
})

test("a loop without an initial value starts undefined", () => {
  const poll = loop("poll", { limit: 2 })(poll => poll.return(poll.break()))
  const initial = compile(poll).bindings.$result
  assert.equal(initial?.(undefined as never), undefined)
})
