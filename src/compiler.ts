import type { Binding, Machine } from "./workflow.js"

export type State =
  | { kind: "run"; assign: string; binding: string; next: string }
  | { kind: "ask"; assign: string; binding: string; output: unknown; next: string }
  | { kind: "return"; assign: string; next: string }
  | { kind: "collect"; assign: string; next: string }
  | { kind: "scope"; next: string }
  | { kind: "done" }

export interface CompiledMachine {
  version: 3
  initial: string
  states: Record<string, State>
}

export function successors(state: State): string[] {
  switch (state.kind) {
    case "done":
      return []
    default:
      return [state.next]
  }
}

export function compile<I, O>(
  _workflow: Machine<I, O>,
): {
  machine: CompiledMachine
  bindings: Record<string, Binding>
} {
  throw new Error("Series compilation is not implemented")
}
