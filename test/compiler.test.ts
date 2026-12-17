import { test } from "vite-plus/test"
import assert from "node:assert/strict"
import { ask, match, run, series, type Machine } from "xmachina"
import { compile } from "xmachina/compiler"

test("reusing a named series gives each instance separate bindings and scope", () => {
  const scan = series(s =>
    s.step(
      "length",
      run(ctx => ctx.diff.length),
    ),
  ) satisfies Machine<{ diff: string }>
  const flow = series(s =>
    s
      .step(
        "diff",
        run(() => "patch"),
      )
      .step("a", scan)
      .step("b", scan),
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

test.fails("match branches write plain results and compilation never runs callbacks", () => {
  const fail = (): string => {
    throw new Error("called while compiling")
  }
  const routed = series(s =>
    s
      .step("diff", run(fail))
      .step(
        "route",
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
})

test("nested return exports just its final value", () => {
  const workflow = series(s =>
    s.step(
      "part",
      series(child =>
        child
          .step(
            "local",
            run(() => 1),
          )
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

test("validate dynamic names", () => {
  const atom = run(() => 1)
  assert.equal(compile(atom).machine.initial, "$result")
  assert.throws(() => compile(series(s => s.step("x.y", atom))), /Invalid name/)
  const dynamic: string = "tag"
  assert.throws(
    () => compile(series(s => s.step("tag", atom).step(dynamic, atom))),
    /Duplicate state/,
  )
})
