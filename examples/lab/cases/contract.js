// Plain data contracts shared by the host worker and each independently mounted UI.
export const integer = (min = 0, max = 99999) => ({ type: 'integer', minimum: min, maximum: max })
export const choice = (...values) => ({ type: 'string', enum: values })
export const rev = integer(1, 10000000)
export function schema(fields) {
  return { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false }
}
export function check(ok, code, detail) {
  if (!ok) throw Object.assign(Error(detail), { code })
}
export const query = (description, read) => ({ description, read })
export const action = (description, fields, apply) => ({
  description,
  fields: { version: rev, ...fields },
  apply,
})
export const metric = (label, val) => [label, String(val)]
export function validate(fields, args) {
  check(
    args &&
      typeof args === 'object' &&
      !Array.isArray(args) &&
      Object.keys(args).length === Object.keys(fields).length,
    'INVALID_ARGUMENTS',
    '参数项不完整或包含多余字段。',
  )
  for (const [k, f] of Object.entries(fields)) {
    const v = args[k]
    const valid = f.pattern
      ? typeof v === 'string' && new RegExp(f.pattern).test(v)
      : f.type === 'integer'
        ? Number.isSafeInteger(v) && v >= f.minimum && v <= f.maximum
        : f.enum.includes(v)
    check(valid, 'INVALID_ARGUMENTS', '请核对 ' + k + ' 的值。')
  }
}
