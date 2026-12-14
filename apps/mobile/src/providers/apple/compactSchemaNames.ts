import type { AppleNativeSchema } from './schema-types';
import type { JsonObject } from '@orot/model-runtime';
import { cleanName } from './schema-helpers';

/** SDK identities are internal names, not output keys or citation IDs. Share one
 * mapping across a request's tool/answer schemas so distinct types stay distinct
 * without repeating long generated ancestry paths in the model context.
 */
export function createCompactSchemaNames() {
  const names = new Map<string, string>();
  const nameFor = (name: string, title: unknown) => {
    if (!names.has(name))
      names.set(
        name,
        'S' +
          (names.size + 1) +
          // A letter boundary keeps numeric title prefixes out of the index.
          (typeof title === 'string' ? 'T' + cleanName(title) : ''),
      );
    return names.get(name)!;
  };
  // The already-validated source schema preserves authored titles separately
  // from generated ancestry; stripping a name must not strip model guidance.
  const compact = (
    schema: AppleNativeSchema,
    raw?: JsonObject,
  ): AppleNativeSchema => {
    switch (schema.kind) {
      case 'array':
        return {
          ...schema,
          item: compact(schema.item, raw?.items as JsonObject | undefined),
        };
      case 'enum':
        return { ...schema, name: nameFor(schema.name, raw?.title) };
      case 'union':
        return {
          ...schema,
          name: nameFor(schema.name, raw?.title),
          choices: schema.choices.map((choice, index) =>
            compact(
              choice,
              (raw?.anyOf as readonly JsonObject[] | undefined)?.[index],
            ),
          ),
        };
      case 'object':
        return {
          ...schema,
          name: nameFor(schema.name, raw?.title),
          properties: schema.properties.map(property => {
            const child = compact(
              property.schema,
              (raw?.properties as Record<string, JsonObject> | undefined)?.[
                property.name
              ],
            );
            // The native bridge emits both property and named-child descriptions;
            // keep identical guidance once on the property to avoid doubling schema tokens.
            const deduplicated =
              typeof property.description === 'string' &&
              'description' in child &&
              child.description === property.description
                ? omitDescription(child)
                : child;
            return {
              ...property,
              schema: deduplicated,
            };
          }),
        };
      default:
        return schema;
    }
  };
  return compact;
}

function omitDescription(schema: AppleNativeSchema): AppleNativeSchema {
  if (!('description' in schema)) return schema;
  const copy: Record<string, unknown> = { ...schema };
  delete copy.description;
  return copy as unknown as AppleNativeSchema;
}
