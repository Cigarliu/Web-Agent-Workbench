// Optional browser entry. The standalone build has no dependency on a TS project or external type packages.
import type { Extension, UIAction, UIComponent, Report as ReportData, LegacyReport } from '../core/index.js'
type Handler<T> = (input: UIAction, signal: AbortSignal) => T | Promise<T>
export interface A2UIOptions {
  slots?: string[]
  prompt?: boolean
  authorize?: Handler<boolean>
  /** Replaces the default delivery to a new agent turn. The event does not authorize a domain write. */
  onAction?: Handler<unknown>
}
export function a2ui(options?: A2UIOptions): Extension
interface Schema<T> {
  readonly _output: T
  optional(): Schema<T | undefined>
}
interface Bound<T> extends Schema<T> {
  min(limit: number): Bound<T>
  max(limit: number): Bound<T>
}
type Fields = Record<string, Schema<unknown>>
type Values<F extends Fields> = { [K in keyof F]: F[K]['_output'] }
interface ObjectSchema<F extends Fields> extends Schema<Values<F>> {
  strict(): ObjectSchema<F>
}
export function defineComponent<F extends Fields>(spec: {
  name: string
  usage: string
  schema: ObjectSchema<F>
  render: (args: { props: Values<F>; buildChild: (id: string) => unknown }) => unknown
}): UIComponent
/** Convenience subset for plain JS extensions. Runtime exports the adapter's actual Zod 3 and React objects. */
export const z: {
  object<F extends Fields>(fields: F): ObjectSchema<F>
  string(): Bound<string>
  number(): Bound<number>
  boolean(): Schema<boolean>
  array<T>(value: Schema<T>): Bound<T[]>
  enum<const T extends readonly string[]>(values: T): Schema<T[number]>
  literal<T extends string | number | boolean>(value: T): Schema<T>
}
export const CommonSchemas: {
  ChildList: Schema<string[]>
  Action: Schema<() => void>
  DynamicBoolean: Schema<boolean>
  DynamicString: Schema<string>
  DynamicNumber: Schema<number>
}
export const React: { createElement(type: unknown, props?: object | null, ...children: unknown[]): unknown }
export const Report: (props: { spec: ReportData | LegacyReport; id?: string; markdown?: unknown }) => unknown
export function mountReport(target: string | Element, spec: ReportData | LegacyReport): { dispose(): void }
