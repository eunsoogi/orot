import type {
  ContextTokenPiece,
  JsonValue,
  LanguageModelRequest,
  NativeContextTokenCounter,
} from '@orot/model-runtime';
import { optionalNativeModule } from '../../native/requireNativeModule';
import { isDailyAppleRequest } from './dailyRequestBinding';
import type { AppleNativeRequest } from './schema';
import { serializeAppleRequest } from './serializeRequest';

interface NativeTokenModule {
  countTokens?(
    pieces: readonly ContextTokenPiece[],
  ): Promise<readonly number[]>;
}

// Mirrors AppleNativeToolSession: the required-tool suffix and its acknowledgement schema.
const requiredToolInstructions =
  '\nCall exactly one provided tool before responding. After receiving its result, acknowledge completion only.';
const toolAcknowledgement = {
  kind: 'object',
  name: 'ToolAcknowledgement',
  properties: [{ name: 'acknowledged', schema: { kind: 'boolean' } }],
} as const;

/** Mirrors appleInstructionsForRegisteredTools in Swift byte for byte. */
function registeredToolInstructions(wire: AppleNativeRequest): string {
  const short = wire.nativeToolInstructions;
  const tools = wire.nativeTools;
  if (
    !short?.trim() ||
    !tools.length ||
    !tools.every(tool => tool.name.trim() && tool.description.trim())
  )
    return wire.instructions;
  const inventory = tools
    .map(tool => tool.name + ': ' + tool.description)
    .join('\n');
  return wire.instructions === short + '\n\nAvailable tools:\n' + inventory
    ? short
    : wire.instructions;
}

/** The four inputs the native send-time check measures for this exact request:
 * prompt, instructions, tools and schema, as the selected session receives them. */
export function appleRequestPieces(
  request: LanguageModelRequest,
): readonly ContextTokenPiece[] {
  const wire = serializeAppleRequest(request);
  const nativeTools =
    isDailyAppleRequest(request) ||
    wire.nativeTools.length > 0 ||
    wire.nativeToolResults.length > 0;
  const required = nativeTools && wire.nativeToolChoice === 'required';
  const instructions = nativeTools
    ? registeredToolInstructions(wire) +
      (required ? requiredToolInstructions : '')
    : wire.instructions;
  const schema = nativeTools
    ? required
      ? toolAcknowledgement
      : wire.nativeResponseSchema
    : wire.schema;
  return [
    { kind: 'prompt', text: wire.prompt },
    { kind: 'instructions', text: instructions },
    {
      kind: 'tools',
      value: (nativeTools ? wire.nativeTools : []) as unknown as JsonValue,
    },
    ...(schema
      ? [{ kind: 'schema' as const, value: schema as unknown as JsonValue }]
      : []),
  ];
}

export const appleContextTokenCounter: NativeContextTokenCounter = {
  requestPieces: appleRequestPieces,
  async countPieces(pieces) {
    const native = optionalNativeModule<NativeTokenModule>(
      'AppleFoundationModelsModule',
    );
    if (!native?.countTokens)
      throw new Error('Native token counting is unavailable.');
    return native.countTokens(pieces);
  },
};
