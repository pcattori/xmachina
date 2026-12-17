import { z } from "zod"

// The phantom signature makes the input contravariant and the output covariant.
// Only the node is needed at runtime.
declare const signature: unique symbol
export interface Machine<Input = unknown, Output = unknown> {
  readonly node: Node
  readonly [signature]?: (input: Input) => Output
}
export type InputOf<M> = M extends Machine<infer I, infer _O> ? I : never
export type OutputOf<M> = M extends Machine<infer _I, infer O> ? O : never

export type Binding = (ctx: never) => unknown
type Entry = { key: string; child: Node }
export type Node =
  | { kind: "run"; fn: Binding }
  | { kind: "ask"; fn: Binding; schema?: z.ZodType }
  | { kind: "series"; entries: readonly Entry[] }
  | { kind: "return"; entries: readonly Entry[]; result: Node }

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

type Keys<T> = T extends unknown ? keyof T : never
type Fresh<C, K extends string> = K & (K extends Keys<C> ? never : unknown)

export interface Series<I, O = {}> extends Machine<I, O> {
  step<const K extends string, R>(
    key: Fresh<I & O, K>,
    child: Machine<I & O, R>,
  ): Series<I, O & Record<K, R>>
  return<R>(result: Machine<I & O, R>): Machine<I, R>
}

function build<I, O = {}>(items: readonly Entry[]): Series<I, O> {
  return {
    node: { kind: "series", entries: items },
    step: (key, child) => build([...items, { key, child: child.node }]),
    return: result => ({ node: { kind: "return", entries: items, result: result.node } }),
  }
}

export function series<I, O>(body: (s: Series<I>) => Machine<I, O>): Machine<I, O> {
  return body(build<I>([]))
}
