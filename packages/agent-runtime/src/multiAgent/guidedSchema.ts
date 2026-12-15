import type { JsonObject, JsonValue, LanguageModelCapabilities } from '@orot/model-runtime';

/**
 * Native guidance is a generation aid. Task/tool validators still enforce the original
 * length, uniqueness and union constraints before any result or tool dispatch is accepted.
 * Unknown keywords remain present so providers reject unsupported shapes explicitly.
 */
export function guidedSchema(schema: JsonObject, keepIntegerMinimum = false): JsonObject {
  const result: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (
      key === 'minimum' &&
      keepIntegerMinimum &&
      schema.type === 'integer' &&
      typeof value === 'number' &&
      Number.isSafeInteger(value)
    ) {
      result.minimum = value;
      continue;
    }
    if (['minLength', 'maxLength', 'uniqueItems', 'minimum', 'maximum'].includes(key)) continue;
    if (key === 'const' && typeof value === 'string') {
      result.enum = [value];
    } else if ((key === 'oneOf' || key === 'anyOf') && Array.isArray(value)) {
      result.anyOf = value.map((item) => guidedSchema(item as JsonObject, keepIntegerMinimum));
    } else if (
      key === 'properties' &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      result.properties = Object.fromEntries(
        Object.entries(value).map(([name, field]) => [
          name,
          guidedSchema(field as JsonObject, keepIntegerMinimum),
        ]),
      );
    } else if (key === 'items' && value && typeof value === 'object' && !Array.isArray(value)) {
      result.items = guidedSchema(value as JsonObject, keepIntegerMinimum);
    } else result[key] = value;
  }
  return result;
}

/** Use the same guidance schema for a Conversation tool on either transport. */
export function conversationNativeToolDefinition(tool: {
  readonly id: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
}) {
  return nativeToolDefinitionWithGuidance(tool, false);
}

function nativeToolDefinitionWithGuidance(
  tool: {
    readonly id: string;
    readonly description: string;
    readonly inputSchema: JsonObject;
  },
  keepIntegerMinimum: boolean,
) {
  return {
    name: tool.id,
    description: tool.description,
    inputSchema: guidedSchema(tool.inputSchema, keepIntegerMinimum),
  };
}

export function conversationToolDefinitionsForProvider(
  tools: readonly {
    readonly id: string;
    readonly description: string;
    readonly inputSchema: JsonObject;
    readonly nativeToolIntegerMinimum?: true;
    readonly nativeToolInputSchema?: JsonObject;
  }[],
  capabilities: LanguageModelCapabilities,
) {
  return tools.map((tool) =>
    nativeToolDefinitionWithGuidance(
      capabilities.processing === 'on-device' && tool.nativeToolInputSchema
        ? { id: tool.id, description: tool.description, inputSchema: tool.nativeToolInputSchema }
        : tool,
      capabilities.nativeToolIntegerMinimum === true && tool.nativeToolIntegerMinimum === true,
    ),
  );
}
