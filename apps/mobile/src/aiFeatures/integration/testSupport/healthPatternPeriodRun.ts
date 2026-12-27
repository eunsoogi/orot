import type { EvidenceBatch } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { medicalDocumentExamTimestamp } from '../../../medicalDocuments/medicalDocumentExamDate';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import { openAiFeatureLocalData } from '../localData';
import { modelToolCall } from './healthPatternToolsFixture';
import type { pastHistorySearchFixture } from './pastHistorySearchFixture';
import { selectedPatternServiceFixture } from './selectedPatternServiceFixture';

type Store = Awaited<ReturnType<typeof pastHistorySearchFixture>>;

/** Synthetic records, written by the writers of the app. */
export function periodRecords({ database, records }: Store) {
  let documents = 0;
  return {
    history: (title: string, date?: string) =>
      records.manualHistory.create({
        kind: 'procedure',
        title,
        details: 'Synthetic details',
        effectiveDate: date ? { status: 'known', date } : { status: 'unknown' },
      }),
    pulse: (id: string, at: string) =>
      records.put('health_observation', {
        ...healthObservation(id, 'heart_rate', at),
        ingestedAt: at,
      } as never),
    symptom: (description: string, at: string) =>
      records.put('symptom_entry', {
        // Not the text itself: a stored identity never reaches a model.
        id: `symptom-${at}`,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        description,
        status: 'active',
      } as never),
    /** `zone` is where the phone was when the person picked the exam date. */
    document: (name: string, date?: string, zone = 'Asia/Seoul') =>
      saveSyntheticDocument(
        database,
        syntheticCheckupDocument(
          `00000000-0000-4000-8000-00000000000${++documents}`,
          name,
        ),
        date && medicalDocumentExamTimestamp(date, zone),
      ),
  };
}

/** One Health Pattern Finder run whose mocked model makes one lookup and then
 * answers. The tools, the period checks and the storage are the app's own. */
export async function runPatternWithLookup({
  query,
  tool = appDataReads.personal,
  external = false,
  denied = false,
  window,
}: {
  readonly query: string;
  readonly tool?: string;
  readonly external?: boolean;
  readonly denied?: boolean;
  readonly window?: {
    fromInclusive: string;
    toExclusive: string;
    timeZone: string;
  };
}) {
  const reads: EvidenceBatch[] = [];
  const f = selectedPatternServiceFixture(external, {
    toolCalling: true,
    window,
    tools: async input => {
      const shared = await createHealthPatternToolSource(
        openAiFeatureLocalData,
      )(input);
      return {
        ...shared,
        tools: shared.tools.map(offered => ({
          ...offered,
          async search(request, runtime) {
            const batch = await offered.search(request, runtime);
            if ('items' in batch) reads.push(batch);
            return batch;
          },
        })),
      };
    },
  });
  f.generate.mockResolvedValueOnce(modelToolCall(tool, query));
  if (denied) f.authorize.mockResolvedValue('renewal_required');
  f.prepare();
  const outcome = await f.service.launch(f.question, {
    signal: f.signal,
    isCurrent: f.isCurrent,
  });
  const requests = f.generate.mock.calls.map(
    ([request]) => request as LanguageModelRequest,
  );
  return {
    outcome,
    requests,
    items: reads.flatMap(read => read.items),
    gaps: reads.flatMap(read => read.coverage.flatMap(({ gaps }) => gaps)),
    /** The answer of the lookup, as the next request carries it. */
    lookup: JSON.stringify(requests[1]?.messages.at(-1) ?? null),
  };
}
