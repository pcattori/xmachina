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

// A loop's second stage. The brand lets `.step(name)` tell it from a machine.
const loopTag: unique symbol = Symbol("loop")
type LoopBody<I, K extends string, S, R> = (
  handle: Loop<I, K, NoInfer<S>>,
) => Machine<I & Record<K, NoInfer<S>>, R>
interface LoopKind<I, K extends string, S> {
  <R extends Transfer>(body: LoopBody<I, K, S, R>): Machine<I, LoopResult<K, R>>
  readonly [loopTag]: { label: K; value: S }
}

// `.step(name)` takes a machine or a loop kind. Writing the parameter as
// `Child<C> | A` (not just `A`) gives `loop(...)` and inline machines a concrete
// contextual type, so they see the sequence so far. `Child` leaves the label and
// value out so they come only from the loop's own arguments.
type Child<C> = { readonly [loopTag]: unknown; (body: never): Machine<C> } | Machine<C, unknown>
type Bind<I, O, E, K extends string, R> = Series<
  I,
  O & Record<K, Exclude<R, Transfer>>,
  E | Extract<R, Transfer>
>
type Stage<I, O, E, K extends string, A> = A extends {
  readonly [loopTag]: { label: infer L extends string; value: infer S }
}
  ? <R extends Transfer>(body: LoopBody<I & O, L, S, R>) => Bind<I, O, E, K, LoopResult<L, R>>
  : A extends Machine<never, infer R>
    ? Bind<I, O, E, K, R>
    : never

export interface Series<I, O = {}, Escapes = never> extends Machine<I, O | Escapes> {
  step<const K extends string>(
    key: Fresh<I & O, K>,
  ): <A extends Child<I & O>>(child: Child<I & O> | A) => Stage<I, O, Escapes, K, A>
  return<R>(result: Machine<I & O, R>): Machine<I, R | Escapes>
}

function build<I, O = {}, Escapes = never>(items: readonly Entry[]): Series<I, O, Escapes> {
  const append = (key: string, child: Machine<never>) =>
    build([...items, { key, child: child.node }])
  return {
    node: { kind: "series", entries: items },
    step: (key: string) =>
      ((child: Machine<never> | ((body: unknown) => Machine<never>)) =>
        typeof child === "function"
          ? (body: unknown) => append(key, child(body))
          : append(key, child)) as never,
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

export function loop<I, const K extends string, S = undefined>(
  // Written out (not aliased) so a bound label's error names the problem.
  label: K & (K extends Keys<I> ? { readonly "label is already bound": never } : unknown),
  options: { initial?: (ctx: Readonly<I>) => S; limit: number },
): LoopKind<I, K, S> {
  const make = (body: (handle: never) => Machine<never>) => {
    const target = Symbol(label)
    const current = (ctx: Record<K, S>) => ctx[label]
    function jump(kind: "break" | "continue", fn: Binding = current) {
      return { node: { kind, target, fn } }
    }
    const handle = {
      ...build([]),
      break: (fn?: Binding) => jump("break", fn),
      continue: (fn?: Binding) => jump("continue", fn),
    }
    return {
      node: {
        kind: "loop",
        variable: label,
        target,
        fn: options.initial ?? (() => undefined),
        maxIterations: options.limit,
        body: body(handle as never).node,
      },
    }
  }
  return Object.assign(make, { [loopTag]: null }) as never
}
