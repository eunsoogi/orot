import type {
  JsonObject,
  JsonValue,
  LanguageModelRequest,
  ToolCall,
} from '@orot/model-runtime';

// Validate bridge JSON before serializing any untrusted terminal packet.
const toolName = /^[A-Za-z0-9_-]{1,128}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isJson(value: unknown, depth = 0): value is JsonValue {
  if (depth > 16) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return !value.includes('\0');
  if (value === null || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.every(item => isJson(item, depth + 1));
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([key, item]) => !key.includes('\0') && isJson(item, depth + 1),
    )
  );
}

export function jsonObject(value: unknown): value is JsonObject {
  return isRecord(value) && isJson(value);
}

export type TextPart = { type: 'text'; text: string };

export function textParts(
  input: Exclude<
    LanguageModelRequest['messages'][number],
    { role: 'tool' }
  >['content'],
) {
  const parts =
    typeof input === 'string'
      ? [{ type: 'text' as const, text: input }]
      : input;
  if (!parts.length) return;
  const text: TextPart[] = [];
  for (const part of parts) {
    if (part.type !== 'text' || part.text.includes('\0')) return;
    text.push({ type: 'text', text: part.text });
  }
  return text;
}

export function nativeCall(call: ToolCall) {
  return {
    type: 'function',
    id: call.id,
    function: { name: call.name, arguments: call.arguments },
  };
}

export function nativeDeclarations(tools: LanguageModelRequest['tools']) {
  const declarations = new Map<
    string,
    {
      type: 'function';
      function: { name: string; description: string; parameters: JsonObject };
    }
  >();
  for (const { name, description = '', inputSchema } of tools ?? []) {
    if (
      !toolName.test(name) ||
      declarations.has(name) ||
      description.includes('\0') ||
      !jsonObject(inputSchema)
    )
      return;
    declarations.set(name, {
      type: 'function',
      function: { name, description, parameters: inputSchema },
    });
  }
  return declarations;
}
