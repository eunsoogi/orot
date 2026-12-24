import type { ToolCall } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  periodWindow,
  visitHealthFixture,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { selectedOption } from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { reportObservation } from './dailyReportFailureStageFixtures';
import {
  createExternalProvider,
  type ExternalProvider,
} from './externalProviderAdapters';

const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const extraRecords = { short: 0, dense: 200 } as const;
export type Size = keyof typeof extraRecords;

/** More synthetic heart rates, one minute apart. */
export async function seedHeartRates(
  records: ReturnType<typeof createRecordRepository>,
  from: string,
  size: Size,
) {
  for (let index = 0; index < extraRecords[size]; index++) {
    const at = new Date(Date.parse(from) + index * 60_000).toISOString();
    await records.put('health_observation', {
      ...reportObservation,
      id: `dense-${index}`,
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      value: { kind: 'quantity', amount: 60 + (index % 40), unit: 'count/min' },
    });
  }
}

/** The model can only cite what a local read returned on this wire. */
export function returnedEvidence(body: string) {
  const id = /evidenceIds[\\"]+:\s*\[[\\"]+([\w-]+)/.exec(body)?.[1];
  if (!id) throw new Error('The read returned no evidence.');
  return id;
}

/** Reads one health period, then saves and reopens the question it supports. */
export async function runExternalVisit(vendor: ExternalProvider, size: Size) {
  const read: ToolCall = {
    id: 'visit-read',
    name: appDataReads.health,
    arguments: {
      window: periodWindow,
      topics: ['measurements'],
      detail: 'weekly',
    },
  };
  const model = await createExternalProvider(vendor, (body, index) => {
    if (!index) return read;
    const id = returnedEvidence(body);
    return JSON.stringify({
      type: 'result',
      value: {
        status: 'suggestions',
        questions: [
          {
            kind: 'confirmed_fact',
            questionText: '이 기간의 기록을 진료에서 어떻게 확인할까요?',
            rationale: '기간별 기록을 의료진과 함께 확인할 수 있어요.',
            priority: 'routine',
            evidenceIds: [id],
          },
        ],
      },
      citations: [id],
    });
  });
  const directory = mkdtempSync(join(tmpdir(), 'orot-external-visit-'));
  const path = join(directory, 'records.sqlite');
  try {
    const f = await visitHealthFixture('measurements', path);
    const confirmConsent = jest.fn(async () => true);
    try {
      await seedHeartRates(f.records, '2026-10-02T00:00:00Z', size);
      const { selection, option } = selectedOption(model.provider);
      const result = await runVisitQuestionWorkflow({
        prepared: f.prepared,
        selection: { ...selection, modelId: model.modelId },
        providerOptions: [{ ...option, modelId: model.modelId }],
        recipient: 'Synthetic account',
        confirmConsent,
      });
      if (result.status !== 'ready') throw new Error(JSON.stringify(result));
      expect(confirmConsent).toHaveBeenCalledTimes(model.bodies.length);
      await f.save({ questions: result.questions });
    } finally {
      f.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      expect(
        await createRecordRepository(reopened.database).list('visit_question'),
      ).toEqual([
        expect.objectContaining({
          questionText: '이 기간의 기록을 진료에서 어떻게 확인할까요?',
          healthContextSources: [
            expect.objectContaining({
              scope: expect.objectContaining({ topic: 'measurements' }),
            }),
          ],
        }),
      ]);
    } finally {
      await reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  return model.bodies.length;
}
