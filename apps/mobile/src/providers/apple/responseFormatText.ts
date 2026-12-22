import type { AppleNativeSchema } from './schema-types';

/** Guidance that would take a large part of the small local window. */
const LONG_GUIDANCE = 1_000;
const BRIEF_GUIDANCE = 700;
/** The shared layout guidance says the same. Without it the local model starts
 * a layout for small talk and then writes blank output until the window is full. */
const plainFirst =
  'Use [] when plain prose is best or when unsure, as in small talk.';

/** Long field guidance keeps its leading sentences, which say what the field is
 * and how to start it. The native layout list has about 1,400 tokens of rules,
 * which would leave no room for saved history. The field, its type and the
 * app's validation of its value stay the same as for every other model. */
export function withBriefGuidance(
  schema: AppleNativeSchema,
): AppleNativeSchema {
  if (schema.kind === 'array')
    return { ...schema, item: withBriefGuidance(schema.item) };
  if (schema.kind === 'union')
    return { ...schema, choices: schema.choices.map(withBriefGuidance) };
  if (schema.kind !== 'object') return schema;
  return {
    ...schema,
    properties: schema.properties.map(property => ({
      ...property,
      ...(property.description && {
        description: leadingSentences(property.description),
      }),
      schema: withBriefGuidance(property.schema),
    })),
  };
}

function leadingSentences(text: string) {
  if (text.length <= LONG_GUIDANCE) return text;
  const end = text.lastIndexOf('. ', BRIEF_GUIDANCE);
  return `${plainFirst} ${text.slice(0, end < 0 ? BRIEF_GUIDANCE : end + 1)}`;
}

/** The same reply without its layout list, which the app accepts as text alone. It
 * is only for asking again after an answer that wrote nothing more where that list
 * begins. The app shows the text alone for every layout that is not complete,
 * whichever model wrote it. */
export function withoutLayout(schema: AppleNativeSchema): AppleNativeSchema {
  if (schema.kind === 'union')
    return { ...schema, choices: schema.choices.map(withoutLayout) };
  if (schema.kind !== 'object') return schema;
  return {
    ...schema,
    properties: schema.properties
      .filter(
        property =>
          property.schema.kind !== 'array' ||
          property.schema.minimumElements ||
          (property.description?.length ?? 0) <= LONG_GUIDANCE,
      )
      .map(property => ({
        ...property,
        schema: withoutLayout(property.schema),
      })),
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
        `${at}${property.optional ? ' (optional)' : ''}: ${typeText(child)}` +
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
