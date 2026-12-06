import { isRecord } from './wireJson';

type Schema = Readonly<Record<string, unknown>>;

/** A small JSON Schema validator for the keywords the app's request schemas use. A
 * vendor may receive a simplified schema; the shared provider checks every response
 * against the caller's original schema here, so a dropped constraint is still enforced
 * before data reaches feature code. Unknown keywords are ignored rather than guessed. */
export function jsonSchemaViolation(
  value: unknown,
  schema: unknown,
  root: unknown = schema,
  path = '$',
): string | null {
  if (schema === true || schema === undefined) return null;
  if (schema === false) return `${path} is not allowed`;
  if (!isRecord(schema)) return null;
  if (typeof schema.$ref === 'string') {
    const target = resolveLocalRef(root, schema.$ref);
    return target === undefined
      ? `${path} uses an unresolved $ref`
      : jsonSchemaViolation(value, target, root, path);
  }
  const type = schema.type;
  if (type !== undefined) {
    const types = Array.isArray(type) ? type : [type];
    if (!types.some(name => matchesType(value, name)))
      return `${path} has the wrong type`;
  }
  if ('const' in schema && !deepEqual(value, schema.const))
    return `${path} differs from const`;
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.some(item => deepEqual(item, value))
  )
    return `${path} is not an allowed value`;
  return (
    stringViolation(value, schema, path) ??
    numberViolation(value, schema, path) ??
    arrayViolation(value, schema, root, path) ??
    objectViolation(value, schema, root, path) ??
    combinatorViolation(value, schema, root, path)
  );
}

function matchesType(value: unknown, name: unknown): boolean {
  switch (name) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isRecord(value);
    default:
      return true;
  }
}

const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function stringViolation(value: unknown, schema: Schema, path: string) {
  if (typeof value !== 'string') return null;
  const length = [...value].length;
  const min = num(schema.minLength);
  const max = num(schema.maxLength);
  if (min !== undefined && length < min) return `${path} is too short`;
  if (max !== undefined && length > max) return `${path} is too long`;
  if (typeof schema.pattern === 'string') {
    let pattern: RegExp | null = null;
    try {
      pattern = new RegExp(schema.pattern, 'u');
    } catch {
      pattern = null;
    }
    if (pattern && !pattern.test(value)) return `${path} breaks its pattern`;
  }
  return null;
}

function numberViolation(value: unknown, schema: Schema, path: string) {
  if (typeof value !== 'number') return null;
  const below = (limit: unknown, inclusive: boolean) =>
    num(limit) !== undefined &&
    (inclusive ? value < num(limit)! : value <= num(limit)!);
  const above = (limit: unknown, inclusive: boolean) =>
    num(limit) !== undefined &&
    (inclusive ? value > num(limit)! : value >= num(limit)!);
  if (below(schema.minimum, true) || below(schema.exclusiveMinimum, false))
    return `${path} is too small`;
  if (above(schema.maximum, true) || above(schema.exclusiveMaximum, false))
    return `${path} is too large`;
  const step = num(schema.multipleOf);
  if (step && Math.abs(value / step - Math.round(value / step)) > 1e-9)
    return `${path} is not a multiple of ${step}`;
  return null;
}

function arrayViolation(
  value: unknown,
  schema: Schema,
  root: unknown,
  path: string,
) {
  if (!Array.isArray(value)) return null;
  const min = num(schema.minItems);
  const max = num(schema.maxItems);
  if (min !== undefined && value.length < min)
    return `${path} has too few items`;
  if (max !== undefined && value.length > max)
    return `${path} has too many items`;
  if (
    schema.uniqueItems === true &&
    value.some((item, index) =>
      value.slice(index + 1).some(other => deepEqual(item, other)),
    )
  )
    return `${path} repeats an item`;
  for (const [index, item] of value.entries()) {
    const violation = jsonSchemaViolation(
      item,
      schema.items,
      root,
      `${path}[${index}]`,
    );
    if (violation) return violation;
  }
  return null;
}

function objectViolation(
  value: unknown,
  schema: Schema,
  root: unknown,
  path: string,
) {
  if (!isRecord(value)) return null;
  const properties = isRecord(schema.properties) ? schema.properties : {};
  if (Array.isArray(schema.required)) {
    const missing = schema.required.find(
      key => typeof key === 'string' && !(key in value),
    );
    if (missing !== undefined) return `${path}.${missing} is required`;
  }
  for (const [key, item] of Object.entries(value)) {
    const own = properties[key];
    const violation =
      own !== undefined
        ? jsonSchemaViolation(item, own, root, `${path}.${key}`)
        : jsonSchemaViolation(
            item,
            schema.additionalProperties,
            root,
            `${path}.${key}`,
          );
    if (violation) return violation;
  }
  return null;
}

function combinatorViolation(
  value: unknown,
  schema: Schema,
  root: unknown,
  path: string,
) {
  const passes = (branch: unknown) =>
    jsonSchemaViolation(value, branch, root, path) === null;
  if (Array.isArray(schema.allOf) && !schema.allOf.every(passes))
    return `${path} breaks allOf`;
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some(passes))
    return `${path} matches no anyOf branch`;
  if (Array.isArray(schema.oneOf) && schema.oneOf.filter(passes).length !== 1)
    return `${path} must match exactly one oneOf branch`;
  return null;
}

function resolveLocalRef(root: unknown, ref: string): unknown {
  if (!ref.startsWith('#')) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(1).split('/').filter(Boolean)) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isRecord(node)) return undefined;
    node = node[key];
  }
  return node;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((item, index) => deepEqual(item, right[index]))
    );
  if (isRecord(left) && isRecord(right)) {
    const keys = Object.keys(left);
    return (
      keys.length === Object.keys(right).length &&
      keys.every(key => key in right && deepEqual(left[key], right[key]))
    );
  }
  return false;
}
