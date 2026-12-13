import type { JsonObject, ToolDefinition } from '@orot/model-runtime';
import {
  asSchema,
  cleanName,
  codedError,
  enumSchema,
  integerSchema,
  ensureOnly,
  arraySchema,
  objectSchema,
  schemaMetadata,
  stringSchema,
  ensureSupportedSchemaKeywords,
  isVisitInstantField,
  visitGuideRoot,
  type VisitGuidePath,
} from './schema-helpers';
import type { AppleNativeSchema } from './schema-types';
export type { AppleNativeRequest, AppleNativeSchema } from './schema-types';

export function compileResponseSchema(
  tools: readonly ToolDefinition[],
  responseSchema?: JsonObject,
  responseName = 'StructuredOutput',
  requireTool = false,
): AppleNativeSchema | undefined {
  if (!tools.length) {
    return responseSchema
      ? compileSchema(responseSchema, cleanName(responseName))
      : undefined;
  }
  const choices: AppleNativeSchema[] = [];
  if (responseSchema && !requireTool) {
    choices.push(
      objectSchema('StructuredChoice', [
        { name: 'kind', schema: enumSchema('StructuredKind', ['structured']) },
        {
          name: 'value',
          schema: compileSchema(responseSchema, 'StructuredValue'),
        },
      ]),
    );
  }
  const toolVariants = tools.map((tool, index) => {
    const args = compileSchema(
      tool.inputSchema,
      'ToolArguments' + index,
      visitGuideRoot(tool),
    );
    if (args.kind !== 'object') {
      throw codedError(
        'INVALID_REQUEST',
        'Tool input schemas must describe an object.',
      );
    }
    return objectSchema('ToolCall' + index, [
      { name: 'name', schema: enumSchema('ToolName' + index, [tool.name]) },
      { name: 'arguments', schema: args },
    ]);
  });
  choices.push(
    objectSchema('ToolCallsChoice', [
      { name: 'kind', schema: enumSchema('ToolCallsKind', ['tool_calls']) },
      {
        name: 'toolCalls',
        schema: {
          kind: 'array',
          item: {
            kind: 'union',
            name: 'ToolCallChoiceItem',
            choices: toolVariants,
          },
          minimumElements: 1,
          maximumElements: requireTool ? 1 : 8,
        },
      },
    ]),
  );
  // A required search has no answer/text branch, so guided generation cannot
  // fabricate a grounded answer before any current evidence has been read.
  if (requireTool) return choices[0];
  choices.push(
    objectSchema('TextChoice', [
      { name: 'kind', schema: enumSchema('TextKind', ['text']) },
      { name: 'text', schema: { kind: 'string' } },
    ]),
  );
  return { kind: 'union', name: 'OrotResponse', choices };
}

export function compileNativeToolSchema(
  tool: ToolDefinition,
  index: number,
): AppleNativeSchema {
  return compileSchema(
    tool.inputSchema,
    'NativeTool' + index,
    visitGuideRoot(tool),
  );
}

function compileSchema(
  raw: JsonObject,
  name: string,
  path?: VisitGuidePath,
): AppleNativeSchema {
  return schemaMetadata(compileSchemaValue(raw, name, path), raw);
}

function compileSchemaValue(
  raw: JsonObject,
  name: string,
  path?: VisitGuidePath,
): AppleNativeSchema {
  const value = raw as Record<string, unknown>;
  ensureSupportedSchemaKeywords(value, isVisitInstantField(path));
  if (value.anyOf !== undefined) {
    ensureOnly(value, ['anyOf', 'title', 'description']);
    if (!Array.isArray(value.anyOf) || value.anyOf.length === 0) {
      throw codedError('INVALID_REQUEST', 'Schema anyOf must contain choices.');
    }
    return {
      kind: 'union',
      name,
      choices: value.anyOf.map((choice, index) =>
        compileSchema(
          asSchema(choice),
          name + 'Choice' + index,
          path && [...path, index],
        ),
      ),
    };
  }
  if (value.enum !== undefined) {
    ensureOnly(value, ['type', 'title', 'description', 'enum']);
    if (value.type !== undefined && value.type !== 'string') {
      throw codedError(
        'INVALID_REQUEST',
        'Only string enum schemas are supported.',
      );
    }
    if (
      !Array.isArray(value.enum) ||
      value.enum.length === 0 ||
      !value.enum.every(item => typeof item === 'string')
    ) {
      throw codedError(
        'UNSUPPORTED_CAPABILITY',
        'Only non-empty string enums are supported.',
      );
    }
    return enumSchema(name, value.enum as string[]);
  }
  switch (value.type) {
    case 'integer':
      return integerSchema(value);
    case 'string':
      return stringSchema(value);
    case 'number':
    case 'boolean':
      ensureOnly(value, ['type', 'title', 'description']);
      return { kind: value.type };
    case 'array':
      return arraySchema(value, item =>
        compileSchema(item, name + 'Item', path && [...path, 'items']),
      );
    case 'object': {
      ensureOnly(value, [
        'type',
        'title',
        'description',
        'properties',
        'required',
        'additionalProperties',
      ]);
      if (
        value.additionalProperties !== undefined &&
        value.additionalProperties !== false
      ) {
        throw codedError(
          'UNSUPPORTED_CAPABILITY',
          'Schema additionalProperties must be false.',
        );
      }
      if (
        value.properties !== undefined &&
        (!value.properties ||
          typeof value.properties !== 'object' ||
          Array.isArray(value.properties))
      ) {
        throw codedError(
          'INVALID_REQUEST',
          'Object schema properties must be an object.',
        );
      }
      if (
        value.required !== undefined &&
        (!Array.isArray(value.required) ||
          !value.required.every(item => typeof item === 'string'))
      ) {
        throw codedError(
          'INVALID_REQUEST',
          'Object schema required must be a string array.',
        );
      }
      const properties = (value.properties ?? {}) as Record<string, unknown>;
      const required = new Set((value.required ?? []) as string[]);
      if ([...required].some(key => !(key in properties))) {
        throw codedError(
          'INVALID_REQUEST',
          'Required schema property is missing.',
        );
      }
      return objectSchema(
        name,
        // Author order keeps discriminators before payloads during guided generation.
        Object.keys(properties).map((key, index) => {
          const schema = asSchema(properties[key]);
          return {
            name: key,
            schema: compileSchema(
              schema,
              name + 'Field' + index,
              path && [...path, key],
            ),
            optional: !required.has(key),
            description:
              typeof schema.description === 'string'
                ? schema.description
                : undefined,
          };
        }),
      );
    }
    default:
      throw codedError('UNSUPPORTED_CAPABILITY', 'Schema type is unsupported.');
  }
}
