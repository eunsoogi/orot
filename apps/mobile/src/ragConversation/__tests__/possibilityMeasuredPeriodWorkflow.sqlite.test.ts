import { materialValues } from '../../aiFeatures/integration/materialValues';
import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import type { EvidenceChunk } from '@orot/rag';
import { createRecordRepository } from '@orot/storage';
import {
  healthObservation,
  medicationDefinition,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { createHealthContextReader } from '../../healthEvidence/healthContext/reader';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { composeMixedMedicationPossibility } from '../possibilityBoundMedicationNarrative';
import { conversationTaskForRequest } from '../compactOrdinaryConversation';
import { restoreConversationTask } from '../conversationTaskVersions';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import { administrative } from '../testSupport/possibilityEvidenceWorkflow';
import { t, formatDate } from '../../i18n';

const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};

test.each([false, true])(
  'preserves the measured value and reported symptom, never the registered schedule (quote catalog=%s)',
  async citeCatalog => {
    return withMigratedConnection(
      createHealthEvidenceTestDatabase(),
      async ({ database }) => {
        const records = createRecordRepository(database);
        const measurement = healthObservation(
          'synthetic-measured',
          'heart_rate',
          '2026-10-01T14:10:00Z',
        );
        await records.put('health_observation', measurement);
        await records.put(
          'medication_definition',
          medicationDefinition('synthetic-catalog', '2026-10-01T00:00:00Z'),
        );
        await records.put('symptom_entry', {
          id: 'synthetic-symptom',
          status: 'active',
          effectiveAt: measurement.effectiveAt,
          recordedAt: measurement.effectiveAt,
          ingestedAt: measurement.ingestedAt,
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: measurement.reviewState,
          description: '합성 증상을 기록했어요.',
        });
        const registry = new LocalEvidenceReferenceRegistry();
        const tool = createHealthContextTool(
          createHealthContextReader(database),
          registry,
          'rag',
        );
        const signal = new AbortController().signal;
        const scope = { sourceKinds: ['personal_record' as const] };
        const batch = await tool.search({
          input: {
            window,
            topics: ['measurements', 'symptoms', 'medications'],
            detail: 'summary',
          },
          operationRunId: 'synthetic-measured-period',
          operationKey: 'synthetic-measured-period',
          allowedScope: scope,
          resultLimit: 8,
          maxPayloadBytes: 20_480,
          signal,
        });
        if ('status' in batch)
          throw new Error('Expected local period evidence.');
        const item = (topic: string) =>
          batch.items.find(row =>
            row.content.includes('"topic":"' + topic + '"'),
          )!;
        expect(item('medications').content).toContain(
          '"useEvidence":"catalog_only"',
        );
        expect(item('measurements').content).toContain(
          '"최근 측정":{"수치":72',
        );
        const citations = [
          item('measurements'),
          item('symptoms'),
          ...(citeCatalog ? [item('medications')] : []),
        ];
        const f = fixture();
        f.generate.mockReset().mockResolvedValue(
          response({
            type: 'result',
            value: { answerKind: 'grounded', answer: administrative },
            citations: citations.map(row => row.evidenceId),
          }),
        );
        const resolve = (ref: Parameters<typeof registry.resolve>[0]) =>
          registry.resolve(ref);
        // Historical checkpoint callers never adopt period measurement rendering.
        expect(
          composeMixedMedicationPossibility([item('measurements')], resolve),
        ).toBeUndefined();
        expect(
          composeMixedMedicationPossibility(
            [item('measurements')],
            () => undefined,
            true,
          ),
        ).toBeUndefined();
        const measured = item('measurements');
        const projection = JSON.parse(
          materialValues(measured.content).slice('health_context: '.length),
        );
        const mixed = (unit: string, occurredAt: string) => ({
          ...measured,
          content:
            'health_context: ' +
            JSON.stringify({
              ...projection,
              quantities: [
                ...projection.quantities,
                {
                  ...projection.quantities[0],
                  unit,
                  latest: { amount: 999, occurredAt },
                },
              ],
            }),
        });
        expect(
          composeMixedMedicationPossibility(
            [mixed('opaque-synthetic-unit', measurement.effectiveAt)],
            resolve,
            true,
          )?.observations,
        ).toMatch(/72/);
        expect(
          composeMixedMedicationPossibility(
            [mixed('opaque-synthetic-unit', '2036-01-01T00:00:00Z')],
            resolve,
            true,
          ),
        ).toBeUndefined();
        const chunks: EvidenceChunk[] = batch.items.map(row => ({
          id: row.evidenceId,
          text: row.content,
          metadata: {
            sourceId: row.sourceId,
            evidenceId: row.evidenceId,
            sourceRecordIds: [],
            evidenceLocator: {
              kind: 'structured_record',
              recordId: row.evidenceId,
            },
            effectiveTime: null,
            recordType: 'health_observation',
            reviewState: { status: 'unreviewed' },
          },
        }));
        const result = await runRagConversationTurn({
          ...f.options,
          entryIntent: 'possibilities',
          explicitPossibilityChoice: true,
          workflow: {
            ...f.options.workflow,
            execution: { ...f.options.workflow.execution, allowedScope: scope },
            revalidateEvidence: (refs, currentSignal) =>
              registry.revalidateEvidence(refs, currentSignal),
          },
          loadCurrentEvidence: async () => ({ batch, chunks }),
          rag: {
            search: jest.fn(async () =>
              chunks.map(chunk => ({
                chunk,
                score: 1,
                lexicalRank: null,
                vectorRank: null,
              })),
            ),
          },
          resolveLocalEvidenceIdentity: ref => registry.resolve(ref),
        });
        if (citeCatalog) {
          expect(result).toEqual({
            status: 'answer',
            answer: t('ragConversation.possibilityAdministrativeCitation'),
            citations: [],
          });
          return;
        }
        expect(result).toMatchObject({
          status: 'answer',
          answer: expect.stringContaining('72'),
          citations: citations.map(row =>
            expect.objectContaining({ evidenceId: row.evidenceId }),
          ),
        });
        expect(result).toMatchObject({
          answer: expect.stringContaining('합성 증상을 기록했어요.'),
        });
        expect(result).toMatchObject({
          answer: expect.stringContaining(
            formatDate(new Date(measurement.effectiveAt), {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: 'UTC',
            }),
          ),
        });
        expect(result).not.toMatchObject({
          answer: expect.stringMatching(
            /예정된 복용|등록된 복용 일정|Synthetic medication/u,
          ),
        });
      },
    );
  },
);

test('fresh routed disease analysis uses the new version without changing prior restore identities', () => {
  const { options } = fixture();
  const choice = conversationTaskForRequest({
    ...options,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
  });
  expect(choice.taskVersion).toBe('78');
  expect(restoreConversationTask(choice)).toBe(choice);
  const prior = restoreConversationTask({
    taskType: choice.taskType,
    taskVersion: '77',
  });
  expect(prior?.taskVersion).toBe('77');
  expect(prior?.systemPrompt).toBe(choice.systemPrompt);
  expect(
    conversationTaskForRequest({
      ...options,
      entryIntent: 'possibilities',
      authoredCurrentRequest: true,
      typedPossibilityReport: true,
    }),
  ).toBe(choice);
  expect(
    conversationTaskForRequest({
      ...options,
      entryIntent: 'possibilities',
    }).taskVersion,
  ).toBe('75');
});
