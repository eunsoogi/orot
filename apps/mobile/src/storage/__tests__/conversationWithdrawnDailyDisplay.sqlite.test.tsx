import type { EvidenceReference } from '@orot/agent-runtime';
import { render, screen } from '@testing-library/react-native';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { createDailyReportSourceResolver } from '../../aiFeatures/integration/dailyReportSources';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import {
  prependSavedHistoryDisplay,
  savedHistoryTranscript,
} from '../../ragConversation/conversationSavedHistoryDisplay';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createDailyReportStorage } from '../dailyReportStorage';
import { calendarCitationData } from '../testSupport/savedCalendarCitations';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Save a synthetic Daily Summary run over two records and a committed chat
 * answer bound to it that cites both, as the app stores them. */
async function saveDailyAnswer(f: Fixture) {
  const day = createDailyReportCalendarWindow({
    localDate: '2026-10-01',
    timeZone: 'UTC',
    requestedAt: '2026-10-01T12:00:00Z',
  });
  if (day.status !== 'ready') throw new Error('Invalid report fixture day');
  const first = {
    ...f.inside,
    ingestedAt: '2026-10-01T01:00:00Z',
    provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  };
  const records = [first, { ...first, id: 'synthetic-second-observation' }];
  for (const record of records)
    await f.repository.put('health_observation', record);
  const members = records.map(record => ({
    source: 'manual' as const,
    recordId: record.id,
    revision: fingerprint(record),
    occurrence: { startInclusive: record.effectiveAt! },
    ingestedAt: record.ingestedAt,
  }));
  const context = createDailyReportContext(
    day.context,
    {
      revision: 'synthetic-snapshot',
      ...(await readHealthContextGeneration(f.db)),
      records: members,
      coverage: [],
    },
    { providerId: 'synthetic', modelId: 'synthetic' },
  );
  const store = createDailyReportStorage(f.db);
  await store.lookup(context.identity);
  const saved = await store.save({
    runId: 'synthetic-run',
    context,
    mode: { kind: 'initial' },
    lineage: members.map(member => ({
      ...member,
      kind: 'health_observation' as const,
      localId: member.recordId,
    })),
    result: {
      status: 'completed',
      report: {
        schemaVersion: 1,
        identity: context.identity,
        generatedAt: '2026-10-01T12:01:00Z',
        observations: members.map(member => ({
          text: 'Synthetic observation',
          sourceReferences: [{ source: 'manual', recordId: member.recordId }],
        })),
        supportedContext: [],
        followUpQuestions: [],
        coverage: [],
      },
    },
  });
  const lookup = await store.lookup(context.identity);
  if (saved.status !== 'saved' || lookup.status !== 'saved')
    throw new Error('Could not save the fixture report');
  const sources = records.map(record => {
    const revision = fingerprint(record);
    return {
      reference: {
        ...f.personal.reference,
        sourceId: record.id,
        evidenceId: record.id,
        sourceRevision: revision,
        evidenceRevision: revision,
      },
      records: [
        { kind: 'health_observation' as const, id: record.id, revision },
      ],
    };
  });
  await f.save('daily', {
    answer: '합성 일일 답변',
    dailyReport: {
      identity: context.identity,
      runId: 'synthetic-run',
      revision: lookup.revision,
    },
    sources,
    citations: sources.map(source => source.reference),
  });
  return {
    ids: records.map(record => record.id),
    identity: context.identity,
    revision: lookup.revision,
  };
}

/** What each source of the saved report says when the person taps it. */
async function tapSources(
  f: Fixture,
  { identity, revision }: Awaited<ReturnType<typeof saveDailyAnswer>>,
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const { signal } = new AbortController();
  const resolve = createDailyReportSourceResolver({
    data: async () => calendarCitationData(f.db),
    registry,
    report: { lookup: createDailyReportStorage(f.db).lookup } as never,
  });
  const open = (mode?: 'presentation' | 'saved-source') =>
    resolve(identity, 'synthetic-run', revision, signal, mode);
  const listed = await open('presentation');
  const { sources } = (await open('saved-source')) as {
    sources: EvidenceReference[];
  };
  const links: string[] = [];
  for (const source of sources)
    links.push(
      (await registry.readSource(source, signal, 'saved-source')).status,
    );
  // A new use never gets the sources of a report that lost a record.
  return { listed: listed.status, reuse: (await open()).status, links };
}

/** The real archive path after a cited record of a saved Daily Summary
 * answer is deleted: the open chat redraws from the saved display, and a
 * reopened chat reads it again through a new store. Both show the answer as
 * before; a link says that its record is gone only when it is opened. */
test.each([
  ['every cited record deleted', 2],
  ['one cited record deleted', 1],
] as const)(
  'a Daily Summary answer (%s) keeps its text and its grouped sources',
  async (_case, deleted) => {
    const f = await setup();
    try {
      const saved = await saveDailyAnswer(f);
      const [firstId, secondId] = saved.ids;
      const resolve = jest.fn();
      const show = async (
        storage: Parameters<typeof conversationSavedHistoryDisplayOption>[0],
      ) => {
        const page = await conversationSavedHistoryDisplayOption(storage)(
          'selected',
          0,
          new AbortController().signal,
        );
        let id = 0;
        const message = savedHistoryTranscript(
          prependSavedHistoryDisplay(page.rows, [], () => (id += 1)),
          [],
        ).find(item => item.role === 'assistant')!;
        const view = await render(
          <DailyReportSourceResolverContext.Provider value={resolve}>
            <ConversationMessage
              message={message}
              showCitations
              onOpenSource={jest.fn()}
              onLinkError={jest.fn()}
            />
          </DailyReportSourceResolverContext.Provider>,
        );
        const prefix = `rag-conversation-message-${message.id}`;
        const shown = {
          shape: {
            count: message.savedCitationSourceCount,
            citations: message.savedCitations?.length,
            target: Boolean(message.archivedCitationTarget),
          },
          grouped: screen.queryByTestId(`${prefix}-report-sources`) !== null,
          labels: screen
            .queryAllByTestId(new RegExp(`^${prefix}-citation-\\d+$`, 'u'))
            .map(item => item.props.accessibilityLabel as string),
        };
        await view.unmount();
        return shown;
      };
      const open = async () => f.storage as never;
      const expected = {
        shape: { count: 2, citations: 2, target: true },
        grouped: true,
        labels: [],
      };
      expect(await show(open)).toEqual(expected);

      await f.repository.delete('health_observation', secondId!);
      if (deleted === 2)
        await f.repository.delete('health_observation', firstId!);
      // The open chat redraws from the saved display after the deletion.
      expect(await show(open)).toEqual(expected);
      // Reopening reads the same saved rows through a new store.
      expect(
        await show(
          async () => createConversationArtifactStorage(f.db) as never,
        ),
      ).toEqual(expected);
      expect(resolve).not.toHaveBeenCalled();
      expect(await tapSources(f, saved)).toEqual({
        listed: 'current',
        reuse: 'stale',
        links: [deleted === 2 ? 'missing' : 'available', 'missing'],
      });
    } finally {
      f.close();
    }
  },
  60000,
);
