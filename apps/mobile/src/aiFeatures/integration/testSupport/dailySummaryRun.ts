import {
  createDailyReportIdentity,
  type DailyReportOutput,
} from '@orot/domain';
import type {
  LanguageModelExecutionOptions,
  LanguageModelRequest,
} from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportRequest,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';
import { dailyTestConsent } from './dailyTestConsent';
import { createReportModel, type ReportRoute } from './reportRoutes';
import { stopControl, type SilentPoint } from './silentReply';

export interface DailyFact {
  readonly index: number;
  readonly text: string;
}
/** The facts in one Daily Summary request, as the app wrote them. */
function requestedFacts(request: LanguageModelRequest): readonly DailyFact[] {
  for (const message of request.messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    try {
      const { facts } = JSON.parse(message.content) as { facts?: DailyFact[] };
      if (facts) return facts;
    } catch {
      // Another message of the request.
    }
  }
  return [];
}

/** Creates, saves and reopens one Daily Summary through the shipping service and the
 * real adapter of the route. `value` answers with the chosen facts. */
export async function runDailySummary(
  route: ReportRoute,
  {
    seed = async () => {},
    value = () => ({ indexes: [0] }),
    day = {
      localDate: '2035-01-01',
      timeZone: 'UTC',
      now: '2035-01-01T12:00:00Z',
    },
    silent,
  }: {
    readonly day?: Readonly<Record<'localDate' | 'timeZone' | 'now', string>>;
    readonly seed?: (database: SqlDatabase) => Promise<void>;
    readonly value?: (facts: readonly DailyFact[]) => object;
    readonly silent?: SilentPoint;
  } = {},
): Promise<{
  readonly bodies: readonly string[];
  readonly report: DailyReportOutput;
  readonly reopened: DailyReportOutput;
}> {
  let facts: readonly DailyFact[] = [];
  const model = await createReportModel(
    route,
    () => JSON.stringify({ type: 'result', value: value(facts) }),
    silent,
  );
  const { provider } = model;
  const stream = provider.stream?.bind(provider);
  const generate = provider.generate.bind(provider);
  // A copy would lose the methods of a provider class.
  Object.assign(provider, {
    generate: (
      request: LanguageModelRequest,
      options?: LanguageModelExecutionOptions,
    ) => {
      facts = requestedFacts(request);
      return generate(request, options);
    },
    ...(stream && {
      stream: (
        request: LanguageModelRequest,
        options?: LanguageModelExecutionOptions,
      ) => {
        facts = requestedFacts(request);
        return stream(request, options);
      },
    }),
  });
  let report!: DailyReportOutput;
  let reopened!: DailyReportOutput;
  await withReopenableDatabase(async connection => {
    const lookup = () =>
      createDailyReportStorage(connection.database).lookup(
        createDailyReportIdentity(day.localDate, day.timeZone),
      );
    await prepareReportDatabase(connection.database);
    await seed(connection.database);
    const consent = dailyTestConsent();
    const result = await createDailyReportService({
      database: connection.database,
      resolveSelected: async () =>
        selectedReportProvider(provider, model.remote, model.modelId),
      consent,
      now: () => day.now,
      createRunId: () => 'external-daily',
    })({ ...reportRequest(stopControl().signal), timeZone: day.timeZone });
    if (result.status !== 'completed') {
      expect((await lookup()).status).not.toBe('saved');
      throw new Error(JSON.stringify(result));
    }
    expect(consent.authorize).toHaveBeenCalledTimes(
      model.approvals(model.bodies.length),
    );
    report = result.report;
    connection.reopen();
    const saved = await lookup();
    if (saved.status !== 'saved') throw new Error(JSON.stringify(saved));
    reopened = saved.report;
  });
  return { bodies: model.bodies, report, reopened };
}
