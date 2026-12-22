import type { HealthPatternPlan } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { readCommittedHealthPatternRecommendations } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { requireSelectedAi } from '../provider';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import type { Selection } from '../selectedHealthPatternTypes';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import {
  reportProvider,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';
import {
  modelReply,
  syntheticHealthPatternTools,
} from './healthPatternToolsFixture';
import { openSelectedPatternDatabase } from './selectedPatternDatabase';
import {
  dailyPatternWindow,
  seedDailyPatternRecords,
  type DailyPatternDensity,
} from './selectedPatternDailyRecords';

const signal = new AbortController().signal;
const isCurrent = () => true;
const owner = { isCurrent, protectedDataAvailable: async () => true };
export const dailyPatternInput = { signal, isCurrent };

/** The production recommendation and selected comparison over 8 weeks of
 * daily synthetic records. The caller closes `sqlite`. */
export async function openDailyPatterns(density?: DailyPatternDensity) {
  const f = await openSelectedPatternDatabase();
  const { database } = f.sqlite;
  await seedDailyPatternRecords(database, f.repository, density);
  const provider = reportProvider();
  const generate = jest
    .spyOn(provider, 'generate')
    .mockImplementation(async request =>
      modelReply({
        type: 'result',
        value: {
          presentation: JSON.stringify(request.messages).includes(
            'no-meaningful-difference',
          )
            ? 'no-meaningful-difference'
            : 'difference-first',
        },
        citations: ['e1'],
      }),
    );
  const service = createSelectedHealthPatternService({
    selectedAi: async () => requireSelectedAi(selectedReportProvider(provider)),
    consent: { authorize: async () => 'authorized' },
    tools: syntheticHealthPatternTools(),
  });
  const readSelectedSeries = createSelectedPatternQuantityReader(
    database,
    owner,
  );
  const launch = (
    plan: HealthPatternPlan,
    weeks: number,
    input: Selection = dailyPatternInput,
  ) => {
    const question = { plan, question: 'Synthetic question' };
    service.prepare({
      question,
      window: dailyPatternWindow(weeks),
      isCurrent,
      readSelectedSeries,
    });
    return service.launch(question, input);
  };
  return {
    ...f,
    database,
    generate,
    service,
    async offered(weeks: number) {
      return eligibleHealthPatternPlans(
        await readCommittedHealthPatternRecommendations(
          createHealthContextReader(database),
          {
            window: dailyPatternWindow(weeks),
            signal,
            current: isCurrent,
            protectedDataAvailable: owner.protectedDataAvailable,
            canSelectAdditionalPlan: supportsSelectedHealthPatternPlan,
          },
        ),
      );
    },
    launch,
    async compare(plan: HealthPatternPlan, weeks: number, open = true) {
      const result = await launch(plan, weeks);
      if (
        result.status !== 'ready' &&
        result.status !== 'no-meaningful-difference'
      )
        throw Error(`${plan.id}: ${result.status}`);
      const opened: string[][] = [];
      for (const reference of open ? result.references : []) {
        const source = await service.openSource(
          result,
          reference,
          dailyPatternInput,
        );
        if (source.status !== 'available') throw Error(source.status);
        const { document } = source;
        if (document.sourceKind === 'personal_record')
          opened.push(document.records.map(({ record }) => record.id));
        else if (document.sourceKind === 'conversation_evidence')
          opened.push([document.source.id]);
        else throw Error(document.sourceKind);
      }
      return { result, opened };
    },
  };
}
