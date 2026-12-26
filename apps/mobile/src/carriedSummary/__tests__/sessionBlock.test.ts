import {
  estimatedMessagesTokens,
  estimatedTextTokens,
} from '@orot/agent-runtime';
import { evidenceConsentScope } from '../../aiFeatures/integration/evidenceConsentScope';
import { sessionBlock, sessionBlockReader } from '../sessionBlock';
import { carriedSummarySizes } from '../summarySize';

const claims = Array.from(
  { length: 400 },
  (_, n) => `합성 요약 문장 ${n}번 "따옴표"입니다.`,
);
const cost = (text: string) =>
  estimatedMessagesTokens([{ role: 'user', content: text }]);

test.each([
  ['a 4,096 window', { contextWindowTokens: 4096 }, 512],
  ['an 8,192 window', { contextWindowTokens: 8192 }, 1024],
  ['a 64,000 window', { contextWindowTokens: 64_000 }, 8000],
  ['a 200,000 window', { contextWindowTokens: 200_000 }, 8000],
  ['an unknown window', {}, 8000],
])('%s limits the whole block as it is sent', (_name, option, limit) => {
  const text = sessionBlock(claims, option)!;
  const kept = (JSON.parse(text) as { summary: string[] }).summary;
  expect(cost(text)).toBeLessThanOrEqual(limit);
  // Whole claims, from the start, and not one more would fit.
  expect(kept).toEqual(claims.slice(0, kept.length));
  const more = JSON.stringify({
    ...JSON.parse(text),
    summary: claims.slice(0, kept.length + 1),
  });
  expect(cost(more)).toBeGreaterThan(limit);
});

test('a summary that was written for this window always fits whole', () => {
  for (const option of [{ contextWindowTokens: 4096 }, {}]) {
    const { summaryTokens } = carriedSummarySizes(option);
    let count = 0;
    while (
      estimatedTextTokens(
        JSON.stringify({ claims: claims.slice(0, count + 1) }),
      ) <= summaryTokens
    )
      count++;
    const written = claims.slice(0, count);
    expect(count).toBeGreaterThan(0);
    expect(JSON.parse(sessionBlock(written, option)!).summary).toEqual(written);
  }
});

test('the block holds one sentence and the summary, and nothing without one', () => {
  expect(JSON.parse(sessionBlock(['하나.'], {})!)).toEqual({
    notice:
      'An AI wrote this summary of earlier sessions. It is not a verified medical fact.',
    summary: ['하나.'],
  });
  expect(sessionBlock([], {})).toBeUndefined();
  expect(
    sessionBlock(['가'.repeat(2000)], { contextWindowTokens: 4096 }),
  ).toBeUndefined();
});

const consentScope = evidenceConsentScope({
  purpose: 'record_conversation',
  generatedArtifacts: true,
  external: false,
  publicWeb: false,
});
const allowedScope = {
  sourceKinds: [
    'personal_record',
    'reviewed_memory',
    'generated_artifact',
  ] as const,
};
const reader = (
  execution: Parameters<typeof sessionBlockReader>[0]['execution'],
  readSessionSummary = jest.fn(async () => ['하나.']),
) =>
  sessionBlockReader({
    storage: { readSessionSummary },
    session: { id: 'session' },
    execution,
    option: undefined,
  });

test.each([
  'health_records',
  'reviewed_memory',
  'conversation',
  'generated_artifacts',
])('a permission without %s leaves the block out', async missing => {
  expect(await reader({ consentScope, allowedScope })!()).toContain('하나.');
  expect(
    reader({
      consentScope: {
        ...consentScope,
        dataCategories: consentScope.dataCategories.filter(
          category => category !== missing,
        ),
      },
      allowedScope,
    }),
  ).toBeUndefined();
});

test('a request limited to a source or a period, or a failed read, goes without it', async () => {
  expect(
    reader({
      consentScope,
      allowedScope: { ...allowedScope, sourceIds: ['a'] },
    }),
  ).toBeUndefined();
  expect(
    reader({
      consentScope,
      allowedScope: {
        ...allowedScope,
        timeRange: {
          fromInclusive: '2026-12-01T00:00:00.000Z',
          toExclusive: '2026-12-02T00:00:00.000Z',
        },
      },
    }),
  ).toBeUndefined();
  const failing = jest.fn(async () => {
    throw new Error('Protected data is not available.');
  });
  expect(await reader({ consentScope, allowedScope }, failing)!()).toBe(
    undefined,
  );
});
