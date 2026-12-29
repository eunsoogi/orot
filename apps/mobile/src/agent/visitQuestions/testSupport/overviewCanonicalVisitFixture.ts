import {
  providerSuccess,
  type JsonObject,
  type LanguageModelRequest,
  type LanguageModelResponse,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  conversationIntentRequests,
  directOverviewVisitRequestText,
} from '../../../aiFeatures/integration/conversationIntent';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { appleRequestPieces } from '../../../providers/apple/contextTokenCounter';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { createPassiveVisitGeneratedDiscovery } from '../overviewVisitPrefetch';
import { visitHealthFixture } from './healthContextFixture';
import { now } from './persistenceFixtures';
import { makeProvider, selectedOption } from './workflowFixtures';

export const canonicalVisitRequest = directOverviewVisitRequestText(
  conversationIntentRequests['visit-questions'],
);

export function complete(structuredOutput: JsonObject): LanguageModelResponse {
  return {
    text: '',
    toolCalls: [],
    finishReason: 'complete',
    structuredOutput,
  };
}

export function scriptedProvider(
  respond: (
    request: LanguageModelRequest,
    call: number,
  ) => LanguageModelResponse | Promise<LanguageModelResponse>,
  config?: {
    readonly remote?: boolean;
    readonly nativeContextAdmission?: boolean;
    readonly nativeVisitToolGuidance?: boolean;
  },
) {
  const remote = config?.remote === true;
  const admission = config?.nativeContextAdmission !== false;
  const guided = config?.nativeVisitToolGuidance !== false;
  const { provider: base, requests } = makeProvider([]);
  const provider: NativeContextTokenSource = {
    ...base,
    id: remote ? 'synthetic-cloud-8k' : APPLE_PROVIDER_ID,
    capabilities: {
      ...base.capabilities,
      processing: remote ? 'remote' : 'on-device',
      ...(guided
        ? {
            nativeVisitToolGuidance: true as const,
            nativeToolIntegerMinimum: true as const,
          }
        : {}),
      structuredOutput: true,
      contextWindowTokens: 8192,
    },
    contextTokenCounter: {
      requestPieces: appleRequestPieces,
      countPieces: async pieces => pieces.map(() => 8),
    },
    retireToolCallback: jest.fn(async () => {
      throw new Error('This fixture never accepts a native callback.');
    }),
    async generate(wire) {
      return providerSuccess(await respond(wire, requests.push(wire) - 1));
    },
  };
  const { selection, option } = selectedOption(
    provider,
    remote ? 'selected-context-remote' : 'on-device',
  );
  return {
    requests,
    selection,
    options: [
      {
        ...option,
        contextWindowTokens: 8192,
        ...(admission ? { nativeContextAdmission: true as const } : {}),
      } satisfies ProviderSelectionOption,
    ],
  };
}

export async function withProtectedVisit(
  body: (
    fixture: Awaited<ReturnType<typeof visitHealthFixture>>,
  ) => Promise<void>,
) {
  jest.useFakeTimers({ now: new Date(now) });
  try {
    const fixture = await visitHealthFixture('sleep');
    try {
      await body(fixture);
      expect(await fixture.records.list('visit_question')).toEqual([]);
    } finally {
      fixture.close();
    }
  } finally {
    jest.useRealTimers();
  }
}

export function passiveTools() {
  const setup = localData([]).data;
  return createPassiveVisitGeneratedDiscovery(
    {
      ...setup,
      async summaryArtifactDiscovery() {
        throw new Error('Offering a catalogue does not read it.');
      },
    },
    new LocalEvidenceReferenceRegistry(),
  );
}
