import { z } from "zod"

// The phantom signature makes the input contravariant and the output covariant.
// Only the node is needed at runtime.
declare const signature: unique symbol
export interface Machine<Input = unknown, Output = unknown> {
  readonly node: Node
  readonly [signature]?: (input: Input) => Output
}
export type InputOf<M> = M extends Machine<infer I, infer _O> ? I : never
export type OutputOf<M> = M extends Machine<infer _I, infer O> ? Exclude<O, Transfer> : never

export type Binding = (ctx: never) => unknown
type Entry = { key: string; child: Node }
export type Node =
  | { kind: "run"; fn: Binding }
  | { kind: "ask"; fn: Binding; schema?: z.ZodType }
  | { kind: "series" | "parallel"; entries: readonly Entry[] }
  | { kind: "return"; entries: readonly Entry[]; result: Node }
  | { kind: "match"; fn: Binding; cases: readonly Entry[] }
  | {
      kind: "loop"
      target: symbol
      variable: string
      fn: Binding
      maxIterations: number
      body: Node
    }
  | { kind: "break" | "continue"; target: symbol; fn: Binding }

export function run<I, R>(fn: (ctx: Readonly<I>) => R): Machine<I, Awaited<R>> {
  return { node: { kind: "run", fn } }
}

export function ask<I>(prompt: (ctx: Readonly<I>) => string): Machine<I, string>
export function ask<I, S extends z.ZodType>(
  schema: S,
  prompt: (ctx: Readonly<I>) => string,
): Machine<I, z.output<S>>
export function ask(arg: z.ZodType | Binding, prompt?: Binding): Machine<never> {
  return typeof arg === "function"
    ? { node: { kind: "ask", fn: arg } }
    : { node: { kind: "ask", schema: arg, fn: prompt! } }
}

function entries(children: Record<string, Machine<never>>): Entry[] {
  return Object.entries(children).map(([key, child]) => ({ key, child: child.node }))
}

// Contextual typing supplies the same input to every child. Reverse mapping
// keeps the output of each child under its own key.
export function parallel<I, O extends Record<string, unknown>>(children: {
  [K in keyof O]: Machine<I, O[K]>
}): Machine<I, O> {
  return { node: { kind: "parallel", entries: entries(children) } }
}

type Keys<T> = T extends unknown ? keyof T : never
type Fresh<C, K extends string> = K & (K extends Keys<C> ? never : unknown)

// Carry non-local jumps separately from the ordinary values visible in context.
// A loop consumes only the jumps addressed to its own variable.
declare const transfer: unique symbol
type Jump<K, Kind, V> = { readonly [transfer]: { target: K; kind: Kind; value: V } }
type Transfer = Jump<string, "break" | "continue", unknown>
type LoopResult<K, R> =
  R extends Jump<K, "break", infer V> ? V : R extends Jump<K, "continue", unknown> ? never : R

export function match<I, const V extends string, R extends Record<V, unknown>>(
  select: (ctx: Readonly<I>) => V,
  cases: { [P in keyof R | V]: Machine<NoInfer<I>, R[P]> },
  ..._errors: string extends V
    ? [finiteSelectorRequired: never]
    : Exclude<keyof R, V> extends never
      ? []
      : [unexpectedCase: never]
): Machine<I, R[V]> {
  return { node: { kind: "match", fn: select, cases: entries(cases) } }
}

export interface Series<I, O = {}, Escapes = never> extends Machine<I, O | Escapes> {
  step<const K extends string>(
    key: Fresh<I & O, K>,
  ): <R>(
    child: Machine<I & O, R>,
  ) => Series<I, O & Record<K, Exclude<R, Transfer>>, Escapes | Extract<R, Transfer>>
  return<R>(result: Machine<I & O, R>): Machine<I, R | Escapes>
}

function build<I, O = {}, Escapes = never>(items: readonly Entry[]): Series<I, O, Escapes> {
  return {
    node: { kind: "series", entries: items },
    step: key => child => build([...items, { key, child: child.node }]),
    return: result => ({ node: { kind: "return", entries: items, result: result.node } }),
  }
}

export function series<I, O>(body: (s: Series<I>) => Machine<I, O>): Machine<I, O> {
  return body(build<I>([]))
}

interface Loop<I, K extends string, S> extends Series<I & Record<K, S>> {
  break(): Machine<unknown, Jump<K, "break", S>>
  break<C, V>(value: (ctx: Readonly<C>) => V): Machine<C, Jump<K, "break", V>>
  continue<C>(value?: (ctx: Readonly<C>) => S): Machine<C, Jump<K, "continue", S>>
}

export function loop<I, const K extends string, S, R extends Transfer>(
  variable: Fresh<I, K>,
  options: { initial: (ctx: Readonly<I>) => S; maxIterations: number },
  body: (handle: Loop<I, K, NoInfer<S>>) => Machine<I & Record<K, NoInfer<S>>, R>,
): Machine<I, LoopResult<K, R>> {
  const target = Symbol(variable)
  const current = (ctx: Record<K, S>) => ctx[variable]
  function jump(kind: "break" | "continue", fn: Binding = current) {
    return { node: { kind, target, fn } }
  }
  const handle = {
    ...build<I & Record<K, S>>([]),
    break: (fn?: Binding) => jump("break", fn),
    continue: (fn?: Binding) => jump("continue", fn),
  } as Loop<I, K, S>
  return {
    node: {
      kind: "loop",
      variable,
      target,
      fn: options.initial,
      maxIterations: options.maxIterations,
      body: body(handle).node,
    },
  }
}
