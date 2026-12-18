import type { RecordRepository } from '@orot/storage';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

export const calfNote = '평소보다 길게 걸은 뒤 종아리가 잠깐 불편했어요';

export async function seedConsultedCalfNote(records: RecordRepository) {
  const at = '2026-10-01T03:00:00Z';
  await records.put('symptom_entry', {
    id: 'synthetic-calf-note',
    status: 'active',
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    description: calfNote,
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
  'stock-rich': ['read', 'write'],
  'stock-unbound-facts': ['read', 'write', 'repair'],
  'stock-unsupported-focus': ['read', 'write', 'repair'],
  'legacy-result': ['scout', 'callback', 'read', 'retire', 'write'],
  'stock-no-observations': ['read', 'scout'],
  'stock-final-refusal': ['read', 'write'],
  'stock-native-unready': ['read', 'write'],
  'stock-native-unready-retired': ['read', 'write'],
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
    offered: offered.filter(tool => tool !== 'local-personal-records'),
    outcomes,
  }).toEqual({
    responseFormat: undefined,
    nativeTools: [],
    offered: ['local-medical-documents'],
    outcomes: ['insufficient'],
  });
}

/** Observe terminal outcomes after the real owned route wrapper, not inside the workflow. */
export async function expectConsultedCapacityOutcome(
  mode: ConsultedWireMode,
  result: Promise<unknown> | undefined,
) {
  const kinds = {
    'stock-native-unready': 'apple_model_not_ready',
    'stock-native-unready-retired': 'cancelled',
    'stock-native-overflow': 'provider_context_limit',
  } as Partial<Record<ConsultedWireMode, string>>;
  const kind = kinds[mode];
  if (kind) await expect(result).resolves.toMatchObject({ kind });
}
