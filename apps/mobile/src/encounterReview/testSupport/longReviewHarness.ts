import { NativeModules } from 'react-native';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_PCC_MODEL_ID } from '../../providers/selection/privateCloudCompute';
import { providerSuccess } from '@orot/model-runtime';
import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { sourceId, sqliteReviewFixture } from './sqliteReview';
import { EncounterReviewController } from '../controller';
import { createEncounterReviewService } from '../service';
import type { NativeChatGPTEncounterPageOwner } from '../chatGPTPlanPageDispatch';
import { assertNativeStockPlanWire } from './nativeStockPlanWire';
import {
  assertSyntheticGuidedApplePrompt,
  installSyntheticEncounterProtection,
} from './appleTranscriptPages';

export const fixture = sqliteReviewFixture(true);
const originalExecution = NativeModules.ConversationExecutionModule;
const originalApplePages = NativeModules.OrotAppleTranscriptPages;
afterEach(() => {
  NativeModules.ConversationExecutionModule = originalExecution;
  NativeModules.OrotAppleTranscriptPages = originalApplePages;
  jest.restoreAllMocks();
});
export const recordingId = sourceId + ':long-route';
const dataText = 'Synthetic ninth line only.';

type RemoteLane = 'pcc' | 'plan' | 'plan-no-owner' | 'api-0' | 'api-1';

export async function harness(
  count = 9,
  lane: 'local' | RemoteLane | 'unsupported' = 'local',
  invalidFinalEvidence?: 'wrong-quote' | 'locked',
  beforeFirstModelReply?: () => Promise<void>,
) {
  const remote = lane !== 'local';
  const selectedPlan = lane === 'plan' || lane === 'plan-no-owner';
  const choice =
    lane === 'pcc'
      ? { providerId: APPLE_PCC_PROVIDER_ID, modelId: APPLE_PCC_MODEL_ID }
      : lane === 'api-0' || lane === 'api-1' // registered API-key vendor
        ? { providerId: apiKeyProviders[+lane[4]!]!.id, modelId: 'synthetic' }
        : {
            providerId: remote
              ? selectedPlan
                ? 'chatgpt-plan:synthetic:synthetic-remote'
                : 'chatgpt-plan:synthetic:choice'
              : APPLE_PROVIDER_ID,
            modelId: remote ? 'synthetic-remote' : 'synthetic-local',
          };
  const repository = fixture.repository();
  const recording = await repository.get('source_record', sourceId);
  const [first] = await repository.transcripts.listForRecording(sourceId);
  if (!recording || !first) throw new Error('Synthetic seed missing.');
  await repository.put('source_record', { ...recording, id: recordingId });
  const segments = Array.from({ length: count }, (_, i) => {
    const transcriptId = recordingId + ':segment-' + i;
    return {
      ...first,
      id: transcriptId + ':r1',
      transcriptId,
      recordingSourceId: recordingId,
      provenance: { ...first.provenance, sourceRecordIds: [recordingId] },
      segmentOrdinal: i,
      text: dataText,
      audioRange: { startMs: 2900 + i, endMs: 2901 + i },
    };
  });
  await repository.transcripts.append(segments);
  const setProtectionGeneration = installSyntheticEncounterProtection(
    recordingId,
    segments,
    lane === 'local',
  );
  const final = segments.at(-1)!;
  const listeners = new Set<
    Parameters<
      NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
    >[0]
  >();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => false,
    end: () => {},
    isActive: async () => false,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  const guarded = guardedNativeDatabase(fixture.database());
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(guarded);
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(choice);
  jest.spyOn(providerSelectionStore, 'liveWitness').mockReturnValue(() => true);
  let calls = 0;
  // Expose a plain provider method: other suites wrap it with jest.spyOn.
  // The separate observer must not turn that wrapper into a recursive mock.
  const ordinaryGenerate = jest.fn(async (request: LanguageModelRequest) => {
    if (selectedPlan) throw new Error('No ordinary Plan transport.');
    if (lane === 'local')
      assertSyntheticGuidedApplePrompt(request, segments, calls);
    return complete();
  });
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: choice.providerId,
    displayName: 'Synthetic local',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: lane === 'local',
      toolCalling: false,
    },
    generate: request => ordinaryGenerate(request),
  };
  async function complete(): ReturnType<LanguageModelProvider['generate']> {
    calls++;
    if (calls === 1) await beforeFirstModelReply?.();
    if (calls > Math.ceil(count / 8)) throw new Error('No model replay.');
    const included =
      count > 32 && lane === 'local'
        ? segments.slice((calls - 1) * 8, calls * 8)
        : calls === Math.ceil(count / 8)
          ? [final]
          : [];
    if (invalidFinalEvidence === 'locked' && included.includes(final))
      listeners.forEach(listener =>
        listener({ kind: 'protectedData', available: false }),
      );
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: {
          candidates: included.map(segment => ({
            kind: 'plan',
            speaker: 'unknown',
            text: dataText,
            evidence: [
              {
                segmentId: segment.id,
                startOffset: 0,
                endOffset: dataText.length,
                quote:
                  invalidFinalEvidence && segment === final
                    ? 'Unsupported synthetic quote.'
                    : dataText,
              },
            ],
          })),
        },
        citations: included.map(segment => segment.id),
      }),
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  }
  // The app dependency never grants a real request in this fixture.
  const prepare = jest.fn<
    ReturnType<NativeChatGPTEncounterPageOwner['prepare']>,
    Parameters<NativeChatGPTEncounterPageOwner['prepare']>
  >(async () => ({
    cancel: jest.fn(),
    admitAndSubmit: () => ({
      stop: jest.fn(),
      terminal: complete().then(output =>
        output.ok ? { text: output.value.text } : null,
      ),
    }),
  }));
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue({
    status: 'ready',
    selection: choice,
    provider,
    modelId: choice.modelId,
    option: {
      provider,
      modelId: choice.modelId,
      displayName: 'Synthetic local',
      privacyBoundary: remote ? 'selected-context-remote' : 'on-device',
      availability: { status: 'available' },
    },
    recipient: remote ? 'synthetic-recipient' : 'on-device',
    remoteProcessing: remote,
    onDeviceSelectionWitness: {
      isCurrent: () => true,
      subscribe: () => () => {},
    },
  });
  const service = createEncounterReviewService(
    undefined,
    undefined,
    lane === 'plan' ? { prepare } : undefined,
  );
  const controller = new EncounterReviewController(
    recordingId,
    service,
    jest.fn(),
  );
  return {
    controller,
    setProtectionGeneration,
    final,
    repository,
    calls: () => calls,
    prepare,
    ordinaryGenerate,
    listeners,
    service,
    choice,
  };
}

export function assertPlanPages(
  {
    prepare,
    ordinaryGenerate,
    choice,
    final,
  }: Awaited<ReturnType<typeof harness>>,
  widths: readonly number[],
) {
  expect(ordinaryGenerate).not.toHaveBeenCalled();
  expect(prepare.mock.calls.map(([entry]) => entry.revisions.length)).toEqual(
    widths,
  );
  for (const [entry] of prepare.mock.calls) {
    assertNativeStockPlanWire(entry.wire);
    expect(entry).toMatchObject({
      account: 'synthetic',
      model: choice.modelId,
      source: recordingId,
    });
  }
  if (widths.at(-1) === 1)
    expect(prepare.mock.calls.at(-1)?.[0].revisions).toEqual([
      { id: final.id, revision: final.revision },
    ]);
}
