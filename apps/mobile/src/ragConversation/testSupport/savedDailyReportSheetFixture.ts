import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { dailyConversationReportHeadings } from '../dailyConversationReportTemplate';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { t } from '../../i18n';
import type { createDailyReportStorage } from '../../storage/dailyReportStorage';
import type { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';

type Fixture = Pick<
  Awaited<ReturnType<typeof setup>>,
  'db' | 'inside' | 'save'
> & { repository: Pick<import('@orot/storage').RecordRepository, 'put'> };

/** Persist the same local report revision in the report store and the Conversation archive. */
export async function saveReport(
  f: Fixture,
  store: ReturnType<typeof createDailyReportStorage>,
  runId: string,
  timeZone: string,
  createdAt: string,
) {
  const day = createDailyReportCalendarWindow({
    localDate: '2026-10-01',
    timeZone,
    requestedAt: '2026-10-01T12:00:00Z',
  });
  if (day.status !== 'ready') throw new Error('Invalid report fixture day');
  const inside = {
    ...f.inside,
    ingestedAt: '2026-10-01T01:00:00Z',
    provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  };
  await f.repository.put('health_observation', inside);
  const member = {
    source: 'manual' as const,
    recordId: inside.id,
    revision: fingerprint(inside),
    occurrence: { startInclusive: inside.effectiveAt! },
    ingestedAt: inside.ingestedAt,
  };
  const context = createDailyReportContext(
    day.context,
    {
      revision: 'synthetic-snapshot',
      ...(await readHealthContextGeneration(f.db)),
      records: [member],
      coverage: [],
    },
    { providerId: 'synthetic', modelId: 'synthetic' },
  );
  await store.lookup(context.identity);
  const saved = await store.save({
    runId,
    context,
    mode: { kind: 'initial' },
    lineage: [{ ...member, kind: 'health_observation', localId: inside.id }],
    result: {
      status: 'completed',
      report: {
        schemaVersion: 1,
        identity: context.identity,
        generatedAt: '2026-10-01T12:01:00Z',
        observations: [
          {
            text: 'Synthetic observation',
            sourceReferences: [{ source: 'manual', recordId: inside.id }],
          },
        ],
        supportedContext: [],
        followUpQuestions: [],
        coverage: [],
      },
    },
  });
  if (saved.status !== 'saved')
    throw new Error(`Could not save fixture report: ${saved.status}`);
  const lookup = await store.lookup(context.identity);
  if (lookup.status !== 'saved')
    throw new Error(`Could not read fixture report: ${lookup.status}`);
  const target = {
    identity: context.identity,
    runId,
    revision: lookup.revision,
  };
  await f.save(runId, {
    createdAt,
    dailyReport: target,
    answer: `# ${t('dailyReport.title')}\n\nSynthetic introduction\n\n## ${dailyConversationReportHeadings()[0]}\nSynthetic report ${runId}`,
  });
  return target;
}
