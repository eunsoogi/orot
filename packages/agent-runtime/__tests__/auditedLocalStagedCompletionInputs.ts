import type { LanguageModelResponse } from '@orot/model-runtime';
import type { EvidenceBatch, EvidenceItem, TaskResponderContract } from '../src';

export const range = {
  fromInclusive: '2026-09-19T00:00:00.000Z',
  toExclusive: '2026-09-21T00:00:00.000Z',
};
export const item: EvidenceItem = {
  sourceKind: 'personal_record',
  sourceId: 'source-synthetic',
  sourceRevision: 'source-r1',
  evidenceId: 'seed-alias',
  evidenceRevision: 'evidence-r1',
  locator: { kind: 'fixture', key: 'one' },
  effectiveTime: null,
  reviewState: 'unknown',
  content: 'Synthetic current documented record.',
};
export const other = { ...item, sourceId: 'source-other', evidenceId: 'distinct-alias' };
export const coverage: EvidenceBatch['coverage'][number] = {
  sourceKind: 'personal_record',
  searchedSourceIds: [item.sourceId],
  requestedTimeRange: range,
  coveredTimeRange: range,
  gaps: [],
  truncated: false,
  resultLimit: 8,
  returnedCount: 0,
};
export const task: TaskResponderContract<string> = {
  taskType: 'fixture-local-bounded-research',
  taskVersion: '1',
  systemPrompt: 'Answer only from verified records.',
  resultSchema: { type: 'string' },
  nativeToolResultMode: 'evidence_references',
  createMessages: (input) => [
    { role: 'user', content: JSON.stringify({ request: input.request, evidence: input.evidence }) },
  ],
  validateResult: (value) =>
    value === 'bounded'
      ? { status: 'valid', value }
      : { status: 'invalid', reason: 'Unexpected fixture result.' },
};
export const toolId = 'local-health-context';
export const output = (value: object): LanguageModelResponse => ({
  text: JSON.stringify(value),
  finishReason: 'complete',
  toolCalls: [],
});
