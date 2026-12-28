import {
  InMemoryFakeLanguageModelProvider,
  resolveStagedAnalysisCapabilities,
  supportsStagedAnalysisCapabilities,
  type NativeContextTokenCounter,
  type NativeContextTokenSource,
} from '../src';

const syntheticCounter: NativeContextTokenCounter = {
  requestPieces: () => [{ kind: 'prompt', text: 'synthetic' }],
  countPieces: async (pieces) => pieces.map(() => 10),
};

function makeProvider(
  processing: 'on-device' | 'remote',
  options: {
    structuredOutput?: boolean;
    toolCalling?: boolean;
    contextWindowTokens?: number;
    withCounter?: boolean;
    withRetire?: boolean;
  } = {},
): NativeContextTokenSource {
  const base = new InMemoryFakeLanguageModelProvider({
    id: processing === 'on-device' ? 'synthetic-local' : 'synthetic-cloud',
    displayName: 'Synthetic Provider',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: options.structuredOutput ?? true,
      toolCalling: options.toolCalling ?? true,
      processing,
      ...(options.contextWindowTokens !== undefined && {
        contextWindowTokens: options.contextWindowTokens,
      }),
    },
  });
  return {
    kind: base.kind,
    id: base.id,
    displayName: base.displayName,
    capabilities: base.capabilities,
    generate: base.generate.bind(base),
    ...(options.withCounter !== false && {
      contextTokenCounter: syntheticCounter,
    }),
    ...(options.withRetire !== false && {
      retireToolCallback: async () => 'drained' as const,
    }),
  };
}

test('resolves identical capabilities and declared window for on-device and cloud models', () => {
  const local = makeProvider('on-device', { contextWindowTokens: 8192 });
  const cloud = makeProvider('remote', { contextWindowTokens: 8192 });

  expect(resolveStagedAnalysisCapabilities(cloud, 8192)).toEqual(
    resolveStagedAnalysisCapabilities(local, 8192),
  );
  expect(supportsStagedAnalysisCapabilities(local, 8192)).toBe(true);
  expect(supportsStagedAnalysisCapabilities(cloud, 8192)).toBe(true);
});

test('never widens a smaller cap and rejects non-positive or non-integer windows', () => {
  const provider = makeProvider('remote', { contextWindowTokens: 8192 });
  expect(resolveStagedAnalysisCapabilities(provider, 4096).declaredWindowTokens).toBe(4096);
  expect(resolveStagedAnalysisCapabilities(provider, 16384).declaredWindowTokens).toBe(8192);
  expect(resolveStagedAnalysisCapabilities(provider, 0).declaredWindowTokens).toBeUndefined();
  expect(resolveStagedAnalysisCapabilities(provider, 4.5).declaredWindowTokens).toBeUndefined();
  expect(supportsStagedAnalysisCapabilities(provider, 0)).toBe(false);

  const undeclared = makeProvider('remote');
  expect(resolveStagedAnalysisCapabilities(undeclared, 8192).declaredWindowTokens).toBe(8192);
  expect(resolveStagedAnalysisCapabilities(undeclared).declaredWindowTokens).toBeUndefined();
});

test.each([
  ['structuredOutput', { structuredOutput: false }],
  ['toolCalling', { toolCalling: false }],
  ['tokenCounter', { withCounter: false }],
  ['retireToolCallback', { withRetire: false }],
] as const)('requires %s regardless of where the model runs', (_missing, overrides) => {
  expect(supportsStagedAnalysisCapabilities(makeProvider('on-device', overrides), 8192)).toBe(
    false,
  );
  expect(supportsStagedAnalysisCapabilities(makeProvider('remote', overrides), 8192)).toBe(false);
});
