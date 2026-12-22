import type { AppleNativeSchema } from './schema-types';

/** Guidance that would take a large part of the small local window. */
const LONG_GUIDANCE = 1_000;

/** An optional list whose guidance is too long to read is left empty instead.
 * This is the native layout list: about 1,400 tokens of rules, for which the
 * local model has not returned a valid layout. The text answer always remains. */
export function withoutLongLists(schema: AppleNativeSchema): AppleNativeSchema {
  if (schema.kind === 'array')
    return { ...schema, item: withoutLongLists(schema.item) };
  if (schema.kind === 'union')
    return { ...schema, choices: schema.choices.map(withoutLongLists) };
  if (schema.kind !== 'object') return schema;
  return {
    ...schema,
    properties: schema.properties.map(property =>
      property.schema.kind === 'array' &&
      !property.schema.minimumElements &&
      (property.description?.length ?? 0) > LONG_GUIDANCE
        ? {
            ...property,
            description: 'Leave it empty.',
            schema: { ...property.schema, maximumElements: 0 },
          }
        : { ...property, schema: withoutLongLists(property.schema) },
    ),
  };
}

/** Leave out optional fields that this turn cannot use. The local model otherwise
 * often fills them, and every extra token delays the answer. */
export function withoutUnused(
  schema: AppleNativeSchema,
  unused: readonly string[],
): AppleNativeSchema {
  if (schema.kind === 'union')
    return {
      ...schema,
      choices: schema.choices.map(choice => withoutUnused(choice, unused)),
    };
  if (schema.kind !== 'object') return schema;
  return {
    ...schema,
    properties: schema.properties
      .filter(({ name, optional }) => !(optional && unused.includes(name)))
      .map(property => ({
        ...property,
        schema: withoutUnused(property.schema, unused),
      })),
  };
}

/** Bound the texts a reply does not show as its answer: optional fields and, with
 * `all`, lookup arguments. The local model can otherwise extend one of them until
 * the window is full. The required answer text keeps its own length. */
export function withShortTexts(
  schema: AppleNativeSchema,
  all = false,
): AppleNativeSchema {
  switch (schema.kind) {
    case 'string':
      return all && !schema.guide ? { ...schema, guide: 'shortText' } : schema;
    case 'array':
      return { ...schema, item: withShortTexts(schema.item, all) };
    case 'union':
      return {
        ...schema,
        choices: schema.choices.map(choice => withShortTexts(choice, all)),
      };
    case 'object':
      return {
        ...schema,
        properties: schema.properties.map(property => ({
          ...property,
          schema: withShortTexts(property.schema, all || property.optional),
        })),
      };
    default:
      return schema;
  }
}

// Without the full schema in the prompt the local model otherwise fills every
// optional field, often with invented text.
const optionalNote = ' (optional, almost always left out)';

/** The response format as one line per field. A kept session reads these lines
 * once, before the conversation. Guided generation still enforces the full
 * schema of every request, so limits and allowed IDs are not repeated here. */
export function responseFormatLines(
  schema: AppleNativeSchema,
  path = '',
): readonly string[] {
  if (schema.kind === 'object')
    return schema.properties.flatMap(property => {
      const at = path ? `${path}.${property.name}` : property.name;
      const child = property.schema;
      const nested = child.kind === 'object' || child.kind === 'union';
      const line =
        `${at}${property.optional ? optionalNote : ''}: ${typeText(child)}` +
        (property.description
          ? `. ${property.description.replace(/^Optional: /, '')}`
          : '');
      return [
        ...(nested && !property.description ? [] : [line]),
        ...responseFormatLines(child, at),
      ];
    });
  if (schema.kind === 'array')
    return responseFormatLines(schema.item, `${path}[]`);
  if (schema.kind === 'union')
    return schema.choices.flatMap((choice, index) => {
      const at = `${path}<choice ${index + 1}>`;
      return [
        ...('description' in choice && choice.description
          ? [`${at}: ${choice.description}`]
          : []),
        ...responseFormatLines(choice, at),
      ];
    });
  return [];
}

/** The smallest reply of this shape with this text, shown as an earlier answer. */
export function responseExample(
  schema: AppleNativeSchema,
  text: string,
): unknown {
  switch (schema.kind) {
    case 'object':
      return Object.fromEntries(
        schema.properties
          .filter(property => !property.optional)
          .map(({ name, schema: child }) => [
            name,
            responseExample(child, text),
          ]),
      );
    case 'union':
      return responseExample(schema.choices[0]!, text);
    case 'enum':
      return schema.values[0];
    case 'array':
      return [];
    case 'string':
      return text;
    case 'boolean':
      return false;
    default:
      return 0;
  }
}

function typeText(schema: AppleNativeSchema): string {
  switch (schema.kind) {
    case 'enum':
      return schema.values.map(value => JSON.stringify(value)).join(' or ');
    case 'array':
      return `list of ${typeText(schema.item)}`;
    case 'union':
      return 'one choice';
    default:
      return schema.kind;
  }
}
