// The `default` of a `switch` that handles every variant of a union. The
// value's type is `never` there, so a variant added later fails to compile.
export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`)
}
