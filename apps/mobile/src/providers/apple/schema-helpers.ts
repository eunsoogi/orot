import { healthNumericToolSchema } from '../../healthEvidence/healthContext/numericRequest';
import { visitInstantPattern } from '../../conversationTools/visitInstantPattern';
import type { JsonObject, ToolDefinition } from '@orot/model-runtime';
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

export { visitInstantPattern };

export type VisitGuidePath = readonly (string | number)[];

const knownSchemaKeywords = new Set([
  'type',
  'title',
  'description',
  'properties',
  'required',
  'items',
  'enum',
  'minItems',
  'minimum',
  'maxItems',
  'additionalProperties',
  'anyOf',
]);

export function ensureSupportedSchemaKeywords(
  value: Record<string, unknown>,
  visitInstant: boolean,
): void {
  if (
    Object.keys(value).some(
      key =>
        !knownSchemaKeywords.has(key) &&
        !(
          key === 'pattern' &&
          visitInstant &&
          value.type === 'string' &&
          value.enum === undefined &&
          value.anyOf === undefined &&
          value.pattern === visitInstantPattern
        ),
    )
  )
    throw unsupportedSchemaKeyword();
}

export function isVisitInstantField(path: VisitGuidePath | undefined): boolean {
  return (
    path?.length === 4 &&
    path[0] === 'period' &&
    path[1] === 1 &&
    path[2] === 'window' &&
    (path[3] === 'fromInclusive' || path[3] === 'toExclusive')
  );
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Only the app's tagged local health tool can guide the two explicit date leaves. */
export function visitGuideRoot(
  tool: ToolDefinition,
): VisitGuidePath | undefined {
  if (tool.name !== 'local-health-context') return undefined;
  const root = record(tool.inputSchema.properties);
  const choices = record(root?.period)?.anyOf;
  const numeric = record(root?.numeric);
  const numericDescriptor = healthNumericToolSchema();
  const ownedNumeric =
    numeric &&
    Object.keys(numeric).length === 2 &&
    numeric.type === numericDescriptor.type &&
    numeric.description === numericDescriptor.description;
  if (
    !root ||
    Object.keys(root).length !== (ownedNumeric ? 4 : 3) ||
    !('topics' in root) ||
    !('detail' in root) ||
    !Array.isArray(choices) ||
    choices.length !== 2
  )
    return undefined;
  const tag = (branch: unknown) =>
    record(record(record(branch)?.properties)?.mode)?.enum;
  const relative = tag(choices[0]);
  const explicit = tag(choices[1]);
  if (
    Array.isArray(relative) &&
    relative.length === 1 &&
    relative[0] === 'relative' &&
    Array.isArray(explicit) &&
    explicit.length === 1 &&
    explicit[0] === 'explicit'
  )
    return [];
}

export function stringSchema(
  value: Record<string, unknown>,
): AppleNativeSchema {
  ensureOnly(value, ['type', 'title', 'description', 'pattern']);
  if (value.pattern === undefined) return { kind: 'string' };
  if (value.pattern === visitInstantPattern)
    return { kind: 'string', guide: 'visitIsoInstant' };
  throw unsupportedSchemaKeyword();
}

function unsupportedSchemaKeyword() {
  return codedError(
    'UNSUPPORTED_CAPABILITY',
    'Schema uses an unsupported JSON Schema keyword.',
  );
}

/** Validate array admission before compiling the scoped element. */
export function arraySchema(
  value: Record<string, unknown>,
  compileItem: (item: JsonObject) => AppleNativeSchema,
): AppleNativeSchema {
  ensureOnly(value, [
    'type',
    'title',
    'description',
    'items',
    'minItems',
    'maxItems',
  ]);
  if (!value.items)
    throw codedError('INVALID_REQUEST', 'Array schema needs items.');
  const minimumElements = numberOption(value.minItems, 'minItems');
  const maximumElements = numberOption(value.maxItems, 'maxItems');
  if (
    minimumElements !== undefined &&
    maximumElements !== undefined &&
    minimumElements > maximumElements
  ) {
    throw codedError(
      'INVALID_REQUEST',
      'Array schema has an invalid item range.',
    );
  }
  return {
    kind: 'array',
    item: compileItem(asSchema(value.items)),
    minimumElements,
    maximumElements,
  };
}
