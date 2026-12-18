import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { createClosedReportEvidenceNames } from '../closedReportEvidenceNames';

function source(
  topic: 'sleep' | 'symptoms',
  id: string,
  content = '합성 기록',
) {
  const original = {
    sourceKind: 'personal_record' as const,
    sourceId: 'protected-synthetic-' + id,
    sourceRevision: 'revision-' + id,
    evidenceId: 'protected-synthetic-' + id,
    evidenceRevision: 'revision-' + id,
    effectiveTime: null,
    reviewState: 'unknown' as const,
    locator: {
      kind: 'health_context_period',
      version: 1,
      topic,
      window: {
        fromInclusive: '2026-10-01T00:00:00.000Z',
        toExclusive: '2026-10-02T00:00:00.000Z',
        timeZone: 'UTC',
      },
    },
  };
  const alias: EvidenceItem = {
    ...original,
    sourceId: 's' + id,
    evidenceId: 'e' + id,
    sourceRevision: 'sr' + id,
    evidenceRevision: 'er' + id,
    locator: { kind: 'local-evidence', token: 'e' + id },
    content,
  };
  return [alias, original] as const;
}
const sleep = source('sleep', '1');
const symptoms = source('symptoms', '2', '정확한 원문 〈미상 기록〉 문구');
const input: TaskResponderInput = {
  request: 'synthetic',
  evidence: { items: [sleep[0], symptoms[0]], coverage: [], conflicts: [] },
};
const resolve = (item: { evidenceId: string }) =>
  [sleep, symptoms].find(
    ([alias]) => alias.evidenceId === item.evidenceId,
  )?.[1];

test('only typed slots translate; ordinary counts and a verified source quotation are byte-identical', () => {
  const projection = createClosedReportEvidenceNames(input, resolve)!;
  const observation =
    '기록 1건. “정확한 원문 〈미상 기록〉 문구” 〈증상 기록〉';
  const value = {
    type: 'result',
    citations: ['〈증상 기록〉'],
    value: {
      answerKind: 'grounded',
      answer: { observations: observation },
      supportingEvidenceIds: ['〈증상 기록〉'],
    },
  };
  expect(projection.canonicalizeResult(value)).toEqual({
    type: 'result',
    citations: ['e2'],
    value: {
      answerKind: 'grounded',
      answer: { observations: observation },
      supportingEvidenceIds: ['e2'],
    },
  });
  const result = (observations: string) => ({
    ...value,
    value: { ...value.value, answer: { observations } },
  });
  expect(
    projection.canonicalizeResult(result('기록 1건 옆에 〈기록 1〉')),
  ).toBeUndefined();
  expect(
    projection.canonicalizeResult(result('〈수면 기록〉')),
  ).toBeUndefined();
  expect(
    projection.canonicalizeResult(result('“정확하지 않은 〈미상 기록〉 문구”')),
  ).toBeUndefined();
  expect(
    projection.canonicalizeResult({ ...value, citations: ['e2'] }),
  ).toBeUndefined();
});

test('ambiguous duplicate topic provides no projection, and unsupported wire and protected alias text stay byte-identical', () => {
  const alternateSleep = source('sleep', '3');
  const duplicateInput = {
    ...input,
    evidence: { ...input.evidence, items: [sleep[0], alternateSleep[0]] },
  };
  expect(
    createClosedReportEvidenceNames(duplicateInput, item =>
      item.evidenceId === 'e1' ? sleep[1] : alternateSleep[1],
    ),
  ).toBeUndefined();
  const projection = createClosedReportEvidenceNames(input, resolve)!;
  const request = {
    messages: [
      {
        role: 'user' as const,
        content: JSON.stringify({
          evidence: [
            { evidenceId: 'e1', content: 'literal e2' },
            { evidenceId: 'e2' },
          ],
          coverage: [],
        }),
      },
    ],
  };
  const before = JSON.stringify(request);
  expect(projection.projectRequest(request)).toBeUndefined();
  expect(JSON.stringify(request)).toBe(before);
  const originalIdCollision = {
    messages: [
      {
        role: 'user' as const,
        content: request.messages[0]!.content.replace(
          'literal e2',
          'literal protected-synthetic-2',
        ),
      },
    ],
  };
  const exactOriginal = JSON.stringify(originalIdCollision);
  expect(projection.projectRequest(originalIdCollision)).toBeUndefined();
  expect(JSON.stringify(originalIdCollision)).toBe(exactOriginal);
});

test('an absent outer slot is copied only by the opted-in structured correction', () => {
  const recover = createClosedReportEvidenceNames(input, resolve, true)!;
  const original = createClosedReportEvidenceNames(input, resolve)!;
  const sparse = {
    type: 'result',
    value: {
      answerKind: 'grounded',
      answer: { observations: '기록 2건' },
      supportingEvidenceIds: ['〈증상 기록〉', '〈수면 기록〉'],
    },
  };
  expect(original.canonicalizeResult(sparse, true)).toBe(sparse);
  expect(recover.canonicalizeResult(sparse, false)).toBe(sparse);
  const repaired = recover.canonicalizeResult(sparse, true);
  expect(repaired).toEqual({
    ...sparse,
    citations: ['e2', 'e1'],
    value: { ...sparse.value, supportingEvidenceIds: ['e2', 'e1'] },
  });
  expect(Object.hasOwn(sparse, 'citations')).toBe(false);
  expect(
    recover.canonicalizeResult({ ...sparse, citations: null }, true),
  ).toHaveProperty('citations', null);
  expect(
    recover.canonicalizeResult({ ...sparse, citations: undefined }, true),
  ).toHaveProperty('citations', undefined);
  expect(
    recover.canonicalizeResult(
      Object.assign(Object.create({ citations: ['〈증상 기록〉'] }), sparse),
      true,
    ),
  ).toBeUndefined();
  const wrongBody = {
    ...sparse,
    value: { ...sparse.value, answerKind: 'conversation' },
  };
  expect(recover.canonicalizeResult(wrongBody, true)).toBe(wrongBody);
});
