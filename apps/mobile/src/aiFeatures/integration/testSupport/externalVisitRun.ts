import type { ToolCall } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  periodWindow,
  visitHealthFixture,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { selectedOption } from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import type { HealthContextTopic } from '../../../healthEvidence/healthContext/types';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { reportObservation } from './dailyReportFailureStageFixtures';
import {
  createReportModel,
  isAppleRoute,
  type ReportRoute,
} from './reportRoutes';
import { stopControl, type SilentPoint } from './silentReply';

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
  const id =
    /evidenceIds[\\"]+:\s*\[[\\"]+([\w-]+)/.exec(body)?.[1] ??
    /evidenceId[\\"]+:\s*[\\"]+([\w-]+)/.exec(body)?.[1];
  if (!id) throw new Error('The read returned no evidence.');
  return id;
}

/** Reads one health period, then saves and reopens the question it supports.
 * Returns the number of requests. */
export async function runExternalVisit(
  route: ReportRoute,
  size: Size,
  silent?: SilentPoint,
) {
  const { bodies } = await visitQuestionRun(route, {
    silent,
    seed: records => seedHeartRates(records, '2026-10-02T00:00:00Z', size),
  });
  return bodies.length;
}

/** The same run with other records or another period. `rationale` writes the
 * reason of the question from the material that the model received. */
export async function visitQuestionRun(
  route: ReportRoute,
  {
    silent,
    seed,
    window = periodWindow,
    topics = ['measurements'],
    rationale = () => '기간별 기록을 의료진과 함께 확인할 수 있어요.',
  }: {
    readonly silent?: SilentPoint;
    readonly seed: (
      records: ReturnType<typeof createRecordRepository>,
    ) => Promise<void>;
    readonly window?: typeof periodWindow;
    readonly topics?: readonly HealthContextTopic[];
    readonly rationale?: (body: string) => string;
  },
) {
  const read: ToolCall = {
    id: 'visit-read',
    name: appDataReads.health,
    arguments: {
      // Apple models get the same period under a tagged argument.
      ...(isAppleRoute(route)
        ? { period: { mode: 'explicit', window } }
        : { window }),
      topics,
      detail: 'weekly',
    },
  };
  const answer = (body: string, index: number) => {
    if (!index) return read;
    // A model with little context first confirms that it has read enough.
    const ready = 'ready_to_finalize';
    if (body.includes(ready)) return JSON.stringify({ decision: ready });
    const id = returnedEvidence(body);
    return JSON.stringify({
      type: 'result',
      value: {
        status: 'suggestions',
        questions: [
          {
            kind: 'confirmed_fact',
            questionText: '이 기간의 기록을 진료에서 어떻게 확인할까요?',
            rationale: rationale(body),
            priority: 'routine',
            evidenceIds: [id],
          },
        ],
      },
      citations: [id],
    });
  };
  const model = await createReportModel(route, answer, silent);
  const directory = mkdtempSync(join(tmpdir(), 'orot-external-visit-'));
  const path = join(directory, 'records.sqlite');
  const saved: string[] = [];
  try {
    const f = await visitHealthFixture('measurements', path);
    const confirmConsent = jest.fn(async () => true);
    try {
      await seed(f.records);
      const { selection, option } = selectedOption(
        model.provider,
        model.remote ? 'selected-context-remote' : 'on-device',
      );
      const result = await runVisitQuestionWorkflow({
        prepared: f.prepared,
        selection: { ...selection, modelId: model.modelId },
        providerOptions: [{ ...option, modelId: model.modelId }],
        recipient: 'Synthetic account',
        confirmConsent,
        signal: stopControl().signal,
      });
      if (result.status !== 'ready') throw new Error(JSON.stringify(result));
      // This confirmation covers one exact payload, also when it is sent again.
      expect(confirmConsent).toHaveBeenCalledTimes(
        model.approvals(new Set(model.bodies).size),
      );
      await f.save({ questions: result.questions });
    } finally {
      f.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      const questions = await createRecordRepository(reopened.database).list(
        'visit_question',
      );
      saved.push(...questions.map(question => JSON.stringify(question)));
      expect(questions).toEqual([
        expect.objectContaining({
          questionText: '이 기간의 기록을 진료에서 어떻게 확인할까요?',
          healthContextSources: [
            expect.objectContaining({
              scope: expect.objectContaining({ topic: topics[0] }),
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
  return { bodies: model.bodies, saved: saved.join('\n') };
}
