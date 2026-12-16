/**
 * Native token sizes of the recording review requests with the shared tools
 * (#3968), on the on-device model through the #3922 host. Synthetic
 * transcripts only. Run on a Mac with the system model:
 *
 *   OROT_APPLE_TURN_HOST=<built host> npx jest --runInBand \
 *     --testMatch '**\/recordingReviewToolSize.bench.ts'
 */
import { extractTranscriptRecap } from '@orot/agent-runtime';
import type { RecapInput } from '@orot/domain';
import {
  type ContextTokenPiece,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import { extractEncounterCandidates } from '../../agent/encounter/extraction';
import { prepareRecordingReviewTools } from '../../conversationTools/recordingReviewTools';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { appleRequestPieces } from '../../providers/apple/contextTokenCounter';
import { spawnAppleTurnHost } from '../../ragConversation/testSupport/appleConversationTurns/appleTurnTransport';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';

const WINDOW = 8192;
const RESPONSE_RESERVE = 1024;
const FRAMING_RESERVE = 256;
const ROUNDS = 3;

// One synthetic sentence of about 370 characters. Sixteen of them fill the
// largest on-device recap chunk (16 units, at most 6,000 characters).
const sentence =
  '합성 환자는 지난 두 주 동안 아침마다 합성약 반 알을 먹었고 오후에는 가끔 어지러웠다고 말했어요 ' +
  '그래서 혈압 기록을 같이 보면서 물을 충분히 마시고 다음 주에 다시 재 보기로 했고 ' +
  '저녁에 먹는 다른 합성약은 그대로 두고 증상이 계속되면 바로 연락하기로 했어요 ' +
  '그리고 다음 진료 때 수면 기록과 걸음 수를 같이 가져오기로 했으며 식사는 평소처럼 하되 ' +
  '짠 음식을 조금 줄여 보기로 했어요 마지막으로 운동은 하루 삼십 분 정도 걷는 것으로 정했어요.';

function segments(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `recording-1:segment:${index}:r1`,
    transcriptId: `recording-1:segment:${index}`,
    recordingSourceId: 'recording-1',
    segmentOrdinal: index,
    revision: 1,
    text: sentence,
    language: 'ko-KR',
    recordingDurationMs: 600000,
    audioRange: { startMs: index * 30000, endMs: index * 30000 + 29000 },
    effectiveAt: '2035-01-02T00:00:00Z',
    recordedAt: '2035-01-02T00:10:00Z',
    ingestedAt: '2035-01-02T00:10:00Z',
    reviewState: { status: 'unreviewed' as const },
    provenance: {
      origin: 'derived' as const,
      sourceRecordIds: ['recording-1'],
      source: {
        system: 'Apple Speech',
        sourceIdentifier: 'dictation_transcriber',
        sourceVersion: 'synthetic',
      },
    },
  }));
}

function recapInput(count: number): RecapInput {
  return {
    recordingSourceId: 'recording-1',
    appointmentId: 'visit-1',
    binding: { fingerprint: 'synthetic-binding', version: 1 },
    questions: [1, 2, 3].map(index => ({
      id: `question-${index}`,
      appointmentId: 'visit-1',
      questionText: `합성 질문 ${index}: 약을 계속 먹어도 되나요?`,
      revision: '2035-01-01T00:00:00Z',
    })),
    segments: segments(count) as never,
  };
}

const unread = async (): Promise<never> => {
  throw new Error('Synthetic size run does not read.');
};

function data(): AiFeatureLocalData {
  // Production data advertises every catalog; the tools never read here.
  return {
    ...localData([]).data,
    readHealthContext: unread,
    summaryArtifactDiscovery: unread,
    conversationArtifactDiscovery: unread,
    researchArtifactDiscovery: unread,
  } as AiFeatureLocalData;
}

function capture(capabilities: LanguageModelProvider['capabilities']) {
  const requests: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    id: 'apple-foundation-models',
    kind: 'language-model',
    displayName: 'Synthetic capture',
    capabilities,
    async generate(request) {
      requests.push(request);
      throw new Error('Captured.');
    },
  };
  return { provider, requests };
}

const consent = { authorize: async () => 'authorized' as const };

async function recapRequest(toolCalling: boolean) {
  const { provider, requests } = capture({
    ...APPLE_PROVIDER_CAPABILITIES,
    streaming: false,
    structuredOutput: false,
    toolCalling,
  });
  const input = recapInput(16);
  const outcome = await extractTranscriptRecap({
    input,
    provider,
    consent,
    signal: new AbortController().signal,
    isCurrent: async () => true,
    evidenceMode: 'references',
    tools: prepareRecordingReviewTools({
      feature: 'recording-recap',
      toolCalling,
      onDevice: true,
      data: data(),
      scope: { sourceKinds: ['personal_record'] },
      recording: {
        sourceId: 'recording-1',
        current: () => true,
        isCurrent: async () => true,
      },
    }).tools,
    execution: {
      operationRunId: 'recap-size',
      providerId: provider.id,
      modelId: 'system-default',
      recipient: 'on-device',
      remoteProcessing: false,
      allowedScope: {
        sourceKinds: ['personal_record'],
        sourceIds: ['recording-1'],
      },
      budget: EVIDENCE_WORKFLOW_BUDGET,
    },
  });
  if (!requests[0])
    throw new Error('No recap request: ' + JSON.stringify(outcome));
  return requests[0];
}

async function encounterRequest(toolCalling: boolean, count: number) {
  const { provider, requests } = capture({
    ...APPLE_PROVIDER_CAPABILITIES,
    streaming: false,
    toolCalling,
  });
  await extractEncounterCandidates({
    transcript: {
      sourceId: 'recording-1',
      segments: segments(count).map(segment => ({
        id: segment.id,
        transcriptId: segment.transcriptId,
        revision: segment.revision,
        text: segment.text,
        effectiveAt: segment.effectiveAt,
        audioRange: segment.audioRange,
      })),
    },
    model: {
      provider,
      consent,
      localData: async () => data(),
      execution: {
        operationRunId: 'encounter-size',
        providerId: provider.id,
        modelId: 'system-default',
        recipient: 'on-device',
        remoteProcessing: false,
        allowedScope: {
          sourceKinds: ['personal_record'],
          sourceIds: ['recording-1'],
        },
        budget: EVIDENCE_WORKFLOW_BUDGET,
      },
    },
    isCurrent: async () => true,
    signal: new AbortController().signal,
  }).catch(error => console.log(String(error)));
  if (!requests[0]) throw new Error('No candidates request.');
  return requests[0];
}

const host = process.env.OROT_APPLE_TURN_HOST;
const run = host ? it : it.skip;

run(
  'reports recording review request sizes on the on-device model',
  async () => {
    const transport = spawnAppleTurnHost(host!);
    try {
      const count = async (pieces: readonly ContextTokenPiece[]) => {
        const rounds = [];
        for (let round = 0; round < ROUNDS; round++)
          rounds.push(await transport.countTokens(pieces));
        return rounds;
      };
      const rows = [];
      for (const [name, build] of [
        ['recap chunk (16 units, references)', recapRequest],
        [
          'candidates page (16 segments)',
          (tools: boolean) => encounterRequest(tools, 16),
        ],
        [
          'candidates page (8 segments)',
          (tools: boolean) => encounterRequest(tools, 8),
        ],
      ] as const) {
        for (const tools of [false, true]) {
          const request = await build(tools);
          const pieces = appleRequestPieces(request);
          const counts = await count(pieces);
          const byKind = Object.fromEntries(
            pieces.map((piece, index) => [
              piece.kind,
              counts.map(round => round[index]),
            ]),
          );
          const total = counts[0]!.reduce((sum, n) => sum + n, 0);
          rows.push({
            request: name,
            tools: request.tools?.map(tool => tool.name) ?? [],
            byKind,
            total,
            leftAfterReserves:
              WINDOW - RESPONSE_RESERVE - FRAMING_RESERVE - total,
          });
        }
      }
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } finally {
      await transport.close();
    }
  },
  600_000,
);
