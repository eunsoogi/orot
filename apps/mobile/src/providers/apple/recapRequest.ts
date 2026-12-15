import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';

// A separate request identity keeps the text profile private to this one
// invocation, even when another call concurrently uses the selected model.
const transformations = new WeakSet<LanguageModelRequest>();

export function isRecapTransformation(request: LanguageModelRequest) {
  return transformations.has(request);
}

/** Narrow the selected adapter to plain generation. Do not instantiate or
 * reselect a second provider, and never expose its normal streaming method. */
export function recapTransformation(
  provider: LanguageModelProvider,
): LanguageModelProvider {
  return {
    id: provider.id,
    kind: provider.kind,
    displayName: provider.displayName,
    capabilities: {
      ...provider.capabilities,
      streaming: false,
      structuredOutputStreaming: false,
      structuredOutput: false,
      toolCalling: false,
    },
    async generate(request, options) {
      const wire = { ...request };
      transformations.add(wire);
      try {
        return await provider.generate(wire, options);
      } finally {
        transformations.delete(wire);
      }
    },
  };
}
