import type { JsonObject } from '@orot/model-runtime';
import type { AppleNativeSchema } from './schema-types';

/** Native named choices need their semantic guidance; retain path identity for siblings. */
export function schemaMetadata(
  schema: AppleNativeSchema,
  raw: JsonObject,
): AppleNativeSchema {
  if (!('name' in schema)) return schema;
  return {
    ...schema,
    name:
      typeof raw.title === 'string'
        ? schema.name + cleanName(raw.title)
        : schema.name,
    ...(typeof raw.description === 'string'
      ? { description: raw.description }
      : {}),
  };
}

export function ensureOnly(
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) {
    throw codedError(
      'UNSUPPORTED_CAPABILITY',
      'Schema uses a keyword that cannot be represented.',
    );
  }
}

export function asSchema(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw codedError('INVALID_REQUEST', 'Nested schema must be an object.');
  }
  return value as JsonObject;
}

export function objectSchema(
  name: string,
  properties: readonly {
    readonly name: string;
    readonly schema: AppleNativeSchema;
    readonly optional?: boolean;
    readonly description?: string;
  }[],
): AppleNativeSchema {
  return {
    kind: 'object',
    name,
    properties: properties.map(property => ({
      name: property.name,
      schema: property.schema,
      optional: property.optional ?? false,
      description: property.description,
    })),
  };
}

export function enumSchema(
  name: string,
  values: readonly string[],
): AppleNativeSchema {
  return { kind: 'enum', name, values };
}

export function numberOption(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw codedError(
      'INVALID_REQUEST',
      name + ' must be a non-negative integer.',
    );
  }
  return value as number;
}

export function cleanName(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9]/gu, '');
  return safe || 'StructuredOutput';
}

export function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

export function integerSchema(
  value: Record<string, unknown>,
): AppleNativeSchema {
  ensureOnly(value, ['type', 'title', 'description', 'minimum']);
  const minimum = value.minimum;
  if (minimum === undefined) return { kind: 'integer' };
  if (typeof minimum !== 'number' || !Number.isSafeInteger(minimum))
    throw codedError(
      'INVALID_REQUEST',
      'Integer minimum must be a safe integer.',
    );
  return { kind: 'integer', minimum };
}

/** One audited lexical guide, not a bridge for arbitrary regular expressions. */
export const visitInstantPattern =
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]+)?(?:Z|[+-][0-9]{2}:?[0-9]{2})$';

export function stringSchema(
  value: Record<string, unknown>,
): AppleNativeSchema {
  ensureOnly(value, ['type', 'title', 'description', 'pattern']);
  if (value.pattern === undefined) return { kind: 'string' };
  if (value.pattern === visitInstantPattern)
    return { kind: 'string', guide: 'visitIsoInstant' };
  throw codedError(
    'UNSUPPORTED_CAPABILITY',
    'Unsupported native string pattern.',
  );
}
