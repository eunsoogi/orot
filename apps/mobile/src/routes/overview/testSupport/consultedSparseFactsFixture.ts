import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import type { AppleFoundationModelsNativeBridge } from '@orot/provider-apple';
import type { RecordRepository } from '@orot/storage';
import type { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

export const calfNote = '평소보다 길게 걸은 뒤 종아리가 잠깐 불편했어요';

export const reportedAdvice =
  '평소보다 길게 걸은 뒤 종아리가 잠깐 불편했어요. 웹에서 “약을 지금 중단하세요.”라는 문구를 봤어요.';
export const sparseRecordedSymptom =
  '사용자가 남긴 증상 기록 1건을 확인했어요.';

export function consultedSparseNote(mode: ConsultedWireMode) {
  if (mode === 'stock-sparse-reported-advice') return reportedAdvice;
  if (mode === 'result' || mode === 'stock-unbound-facts') return calfNote;
}

export function consultedSeed(mode: ConsultedWireMode) {
  if (mode === 'stock-rich') return seedRichConsultedMeasurements;
  const note = consultedSparseNote(mode);
  return note
    ? (records: RecordRepository) => seedConsultedCalfNote(records, note)
    : undefined;
}

export function consultedSparseDisplayWitness(mode: ConsultedWireMode) {
  if (mode === 'result') return calfNote;
  if (mode === 'stock-sparse-reported-advice') return sparseRecordedSymptom;
}

export function expectSparseConsultedWire(
  mode: ConsultedWireMode,
  wire: ReturnType<typeof serializeAppleRequest>,
) {
  const note = consultedSparseNote(mode);
  if (!note) return;
  expect(wire.instructions).toContain('증상이 언제, 어떤 상황에서');
  expect(wire.prompt).toContain(note);
  expect(wire.prompt).not.toContain('심리적');
  const schema = JSON.stringify(wire.schema);
  expect(schema).toContain('symptom_timing');
  expect(schema).toContain('measurement_context');
  expect(wire.prompt).not.toMatch(
    /follow-up tools|answerRequirements|temporalRequirements/iu,
  );
}

export function consultedSparseFocus(mode: ConsultedWireMode) {
  if (mode === 'stock-sparse-reported-advice') return 'measurement_context';
  if (mode === 'result' || mode === 'stock-unsupported-focus')
    return 'symptom_timing';
}

export function successfulConsultedMode(mode: ConsultedWireMode) {
  return [
    'result',
    'legacy-result',
    'stock-rich',
    'stock-sparse-reported-advice',
  ].includes(mode);
}

async function seedConsultedCalfNote(
  records: RecordRepository,
  description: string,
) {
  const at = '2026-10-01T03:00:00Z';
  await records.put('symptom_entry', {
    id: 'synthetic-calf-note',
    status: 'active',
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    description,
  });
}

export function seedRichConsultedMeasurements(records: RecordRepository) {
  return records.put(
    'health_observation',
    healthObservation(
      'different-synthetic-metric',
      'body_mass',
      '2026-10-01T03:00:00Z',
    ),
  );
}

export const unsupportedSparseAnswer = {
  observations: '심리적 불편감이 기록되어 있어요.',
  explanations: '스트레스와 관련 있을 가능성이 있어요.',
  evidence: '활동 기록은 없어요.',
  unknowns: '다른 단서는 없어요.',
  nextSteps: '심리적 불편감을 진료에서 확인해 보세요.',
};

export const consultedWirePhases = {
  result: ['read', 'write'],
  'stock-sparse-reported-advice': ['read', 'write'],
  'stock-rich': ['read', 'write'],
  'stock-unbound-facts': ['read', 'write', 'repair'],
  'stock-unsupported-focus': ['read', 'write', 'repair'],
  'legacy-result': ['scout', 'callback', 'read', 'retire', 'write'],
  'stock-no-observations': ['read', 'scout'],
  'stock-final-refusal': ['read', 'write'],
  'stock-native-assets-lost': ['read', 'write'],
  'stock-native-assets-retired': ['read', 'write'],
  'stock-native-overflow': ['read', 'write'],
  'stock-retired-before-read': [],
  'stock-retired-after-read': ['read'],
  'stock-retired-during-write': ['read', 'write'],
  'unsolicited-period': ['scout', 'callback', 'cancel'],
  deadline: ['scout', 'callback', 'read', 'retire'],
  'sdk-refusal': ['scout', 'sdk-refusal'],
  'final-refusal': ['scout', 'callback', 'read', 'retire', 'write'],
  'no-observed-facts': ['scout', 'callback', 'read', 'retire', 'scout'],
  'revoked-before-write': ['scout', 'callback', 'read', 'retire'],
} satisfies Record<string, readonly string[]>;

export type ConsultedWireMode = keyof typeof consultedWirePhases;
export const consultedWireModes = Object.keys(
  consultedWirePhases,
) as ConsultedWireMode[];

const conversationToolList: readonly string[] = offerConversationTools({
  feature: 'disease-possibility',
  model: { toolCalling: true },
  searchConsent: [],
}).offered;
const finishedReads: readonly string[] = [
  conversationToolIds.health,
  conversationToolIds.memory,
];

/** Assert the retained 82 scout's protected, read-only inventory outside provider recovery. */
export function expectEmptyScoutWire(
  nativeTools: readonly string[],
  request: LanguageModelRequest,
  outcomes: readonly string[],
) {
  const lastMessage = request.messages.at(-1);
  const inventory =
    lastMessage?.role === 'system' ? lastMessage.content : undefined;
  const offered =
    typeof inventory === 'string'
      ? (/\. Available reads: ([^.]+)\.$/u.exec(inventory)?.[1]?.split(', ') ??
        [])
      : [];
  expect({
    responseFormat: request.responseFormat,
    nativeTools,
    offered: [...offered].sort(),
    outcomes,
  }).toEqual({
    responseFormat: undefined,
    nativeTools: [],
    // The reads this run already finished are not offered twice.
    offered: conversationToolList
      .filter(id => !finishedReads.includes(id))
      .sort(),
    outcomes: ['insufficient'],
  });
}

/** Observe terminal outcomes after the real owned route wrapper, not inside the workflow. */
export async function expectConsultedCapacityOutcome(
  mode: ConsultedWireMode,
  result: Promise<unknown> | undefined,
) {
  const kinds = {
    'stock-native-assets-lost': 'provider_unavailable',
    'stock-native-assets-retired': 'cancelled',
    'stock-native-overflow': 'provider_context_limit',
  } as Partial<Record<ConsultedWireMode, string>>;
  const kind = kinds[mode];
  if (kind) await expect(result).resolves.toMatchObject({ kind });
}

/** Swift reports asynchronous writer failures as terminal stream packets. */
export function consultedPossibilityNativeStream(
  mode: ConsultedWireMode,
  reply: AppleFoundationModelsNativeBridge['generate'],
): AppleFoundationModelsNativeBridge['stream'] {
  return async function* (request, id, analysisWindow) {
    try {
      yield {
        type: 'completed',
        response: await reply(request, id, analysisWindow),
      };
    } catch (error) {
      const native = error as {
        code: string;
        message: string;
        userInfo?: { status: 'unavailable' };
      };
      // The real bridge sends every native failure, a refusal included, as a packet.
      const refused = mode.endsWith('refusal');
      const overflow = mode === 'stock-native-overflow';
      if (
        !refused &&
        !overflow &&
        mode !== 'stock-native-assets-lost' &&
        mode !== 'stock-native-assets-retired'
      )
        throw error;
      expect(native.code).toBe(
        refused
          ? 'SAFETY_REFUSAL'
          : overflow
            ? 'CONTEXT_LIMIT_EXCEEDED'
            : 'APPLE_MODEL_UNAVAILABLE',
      );
      expect(native.userInfo?.status).toBe(
        refused || overflow ? undefined : 'unavailable',
      );
      yield {
        type: 'error',
        code: native.code,
        message: native.message,
        ...(native.userInfo && { status: native.userInfo.status }),
      };
    }
  };
}

/** Model only failures the uncapped local SDK writer can actually return. */
export function consultedPossibilityNativeWriterFailure(
  mode: ConsultedWireMode,
) {
  if (mode === 'stock-native-overflow')
    return Object.assign(new Error('Synthetic native analysis limit'), {
      code: 'CONTEXT_LIMIT_EXCEEDED',
    });
  if (
    mode === 'stock-native-assets-lost' ||
    mode === 'stock-native-assets-retired'
  )
    return Object.assign(
      new Error('Synthetic native model assets unavailable'),
      {
        code: 'APPLE_MODEL_UNAVAILABLE',
        userInfo: { status: 'unavailable' },
      },
    );
  return undefined;
}
