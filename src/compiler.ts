import { z } from "zod"
import type { Binding, Machine, Node } from "./workflow.js"

export type State =
  | { kind: "run"; assign: string; binding: string; next: string }
  | { kind: "ask"; assign: string; binding: string; output: unknown; next: string }
  | { kind: "match"; binding: string; cases: Record<string, string> }
  | { kind: "return"; assign: string; next: string }
  | { kind: "fork"; branches: string[]; join: string }
  | { kind: "join" | "collect"; assign: string; next: string }
  | { kind: "scope"; next: string }
  | {
      kind: "loop"
      assign: string
      variable: string
      binding: string
      next: string
    }
  | {
      kind: "check"
      loop: string
      maxIterations: number
      next: string
      exhausted: string
    }
  | { kind: "break" | "continue"; loop: string; binding: string; next: string }
  | { kind: "failed" | "done" }

export interface CompiledMachine {
  version: 3
  initial: string
  states: Record<string, State>
}

export function successors(state: State): string[] {
  switch (state.kind) {
    case "match":
      return Object.values(state.cases)
    case "fork":
      return state.branches
    case "check":
      return [state.next, state.exhausted]
    case "done":
    case "failed":
      return []
    default:
      return [state.next]
  }
}

function name(key: string) {
  if (!/^[\w-]+$/.test(key) || key === "__proto__") {
    throw new Error(`Invalid name "${key}" (use letters, numbers, underscores or hyphens)`)
  }
  return key
}

type Targets = ReadonlyMap<symbol, { id: string; check: string; after?: string }>

// The path identifies a state globally. The assignment is local to a context.
// Compile backwards from the desired continuation. A path without one must
// transfer control to the enclosing loop.
export function compile<I, O>(workflow: Machine<I, O>) {
  const states: Record<string, State> = Object.create(null)
  const bindings: Record<string, Binding> = Object.create(null)
  function put(id: string, state: State) {
    if (Object.hasOwn(states, id)) throw new Error(`Duplicate state "${id}"`)
    states[id] = state
    return id
  }

  function sequence(node: Node, prefix: string, next?: string, targets: Targets = new Map()) {
    if (node.kind !== "series" && node.kind !== "return") {
      return emit(node, prefix + "$result", "$result", next, targets)
    }
    let target =
      node.kind === "return"
        ? emit(node.result, prefix + "$return", "$result", next, targets)
        : next
    for (const { key, child } of [...node.entries].reverse()) {
      target = emit(child, prefix + name(key), key, target, targets)
    }
    if (!target) throw new Error("Empty loop body")
    return target
  }

  function emit(
    node: Node,
    id: string,
    key: string,
    next?: string,
    targets: Targets = new Map(),
  ): string {
    function onward() {
      if (!next) throw new Error(`Loop path at ${id} must end with break or continue`)
      return next
    }
    if ("fn" in node) bindings[id] = node.fn
    switch (node.kind) {
      case "run":
        return put(id, { kind: "run", assign: key, binding: id, next: onward() })
      case "ask":
        return put(id, {
          kind: "ask",
          assign: key,
          binding: id,
          output: node.schema ? z.toJSONSchema(node.schema) : { type: "string" },
          next: onward(),
        })
      case "series":
      case "return": {
        const collect =
          node.kind === "series"
            ? put(id + ".$collect", { kind: "collect", assign: key, next: onward() })
            : next && put(id + ".$yield", { kind: "return", assign: key, next })
        return put(id, { kind: "scope", next: sequence(node, id + ".", collect, targets) })
      }
      case "parallel": {
        if (!node.entries.length) throw new Error("Empty parallel group")
        const join = put(id + ".$join", { kind: "join", assign: key, next: onward() })
        const branches = node.entries.map(({ key, child }) =>
          emit(child, id + "." + name(key), key, join),
        )
        return put(id, { kind: "fork", branches, join })
      }
      case "match": {
        if (!node.cases.length) throw new Error("Empty match")
        const cases = Object.fromEntries(
          node.cases.map(({ key: label, child }) => [
            label,
            emit(child, id + "." + name(label), key, next, targets),
          ]),
        )
        return put(id, { kind: "match", binding: id, cases })
      }
      case "loop": {
        if (!Number.isSafeInteger(node.maxIterations) || node.maxIterations < 1) {
          throw new Error("maxIterations must be a positive integer")
        }
        const check = id + ".$check"
        const exhausted = put(id + ".$exhausted", { kind: "failed" })
        const inner = new Map(targets).set(node.target, { id, check, after: next })
        const child = sequence(node.body, id + ".", undefined, inner)
        // Continue goes through the budget check, bypassing the initializer.
        put(check, {
          kind: "check",
          loop: id,
          maxIterations: node.maxIterations,
          next: child,
          exhausted,
        })
        return put(id, {
          kind: "loop",
          binding: id,
          variable: name(node.variable),
          assign: key,
          next: check,
        })
      }
      case "break":
      case "continue": {
        const target = targets.get(node.target)
        if (!target)
          throw new Error(
            `${node.kind} cannot leave its lexical scope or cross a parallel boundary`,
          )
        const destination = node.kind === "continue" ? target.check : target.after
        if (!destination)
          throw new Error("Loop result must be consumed before leaving its enclosing loop")
        return put(id, { kind: node.kind, loop: target.id, binding: id, next: destination })
      }
    }
  }

  const initial = sequence(workflow.node, "", put("$done", { kind: "done" }))
  const machine: CompiledMachine = { version: 3, initial, states: {} }
  const pending = new Set([initial])
  for (const id of pending) {
    const state = states[id]
    if (!state) throw new Error(`Dangling edge to ${id}`)
    machine.states[id] = state
    for (const target of successors(state)) pending.add(target)
  }
  if (pending.size !== Object.keys(states).length) throw new Error("Unreachable states")
  return { machine, bindings }
}
