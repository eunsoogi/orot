import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/deviceKeychain';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import { text as healthText } from '../../storage/testSupport/olderClosedReports';
import {
  availabilityCases,
  readReportAvailability,
  savedBodies,
  setSavedReportState,
  shouldOpen,
} from '../../storage/testSupport/savedReportAvailabilityFixture';

const readable = (open: boolean, recent: boolean) => ({
  recordsReadable: open,
  detailOriginal: open,
  detailRewrite: false,
  detailClosed: !open,
  parentOriginal: open,
  parentRewrite: false,
  parentClosed: !open,
  recentStock: recent,
  recentIndexed: recent,
  deletable: true,
});

describe.each(['current', 'older'] as const)('Daily Summary %s', version => {
  test.each(availabilityCases)(
    'the same exact saved body through all offered readers: %s',
    state =>
      withReopenableDatabase(async f => {
        const { candidate } = await dailyReportRecoveryFixture(f.database);
        const storage = createDailyReportStorage(f.database);
        expect(await storage.save(candidate)).toEqual({ status: 'saved' });
        const id = candidate.runId;
        const session = 'availability-session';
        const artifact = 'availability-card';
        const conversations = createConversationArtifactStorage(f.database);
        await conversations.createSession(
          session,
          await conversations.currentGeneration(),
        );
        const turn = {
          id: artifact,
          sessionId: session,
          status: 'complete' as const,
          createdAt: '2035-01-01T12:02:00.000Z',
          question: 'Synthetic daily question',
          answer: 'Synthetic report',
          providerId: 'local',
          modelId: 'fixture',
          sources: [],
          citations: [],
          dailyReport: {
            identity: candidate.context.identity,
            runId: id,
            revision: 1,
          },
        };
        await conversations.startRequest({
          id: artifact,
          sessionId: session,
          sessionVersion: 0,
          question: turn.question,
          createdAt: turn.createdAt,
        });
        await conversations.append(turn);
        expect(
          await conversations.bookmarkDailyReport({
            artifactId: artifact,
            lease: { id: session, version: 0 },
            current: () => true,
          }),
        ).toBe(true);
        if (version === 'older')
          expect(
            await storage.save({
              ...candidate,
              runId: 'availability-newer',
              mode: { kind: 'revise', expectedRunId: id },
              result: {
                ...candidate.result,
                report: {
                  ...candidate.result.report,
                  generatedAt: '2035-01-01T12:03:00Z',
                  observations: candidate.result.report.observations.map(c => ({
                    ...c,
                    text: 'Distinct newer report',
                  })),
                },
              },
            }),
          ).toEqual({ status: 'saved' });
        await setSavedReportState(f.database, id, 'daily', state);
        const before = await savedBodies(f.database);
        f.reopen();
        const report = await readReportAvailability(
          f.database,
          id,
          'Synthetic report',
        );
        const reopened = createConversationArtifactStorage(f.database);
        const offered = await reopened.listSavedGeneratedReportReferences();
        const bookmarked = await reopened.readSavedGeneratedReportReference(
          artifact,
          () => true,
        );
        const lookup = await createDailyReportStorage(f.database).lookup(
          candidate.context.identity,
          undefined,
          'overview-presentation',
        );
        const actual = {
          ...report,
          bookmarkOffered: offered.some(item => item.artifactId === artifact),
          bookmarkRun: bookmarked?.runId ?? null,
          bookmarkRewrite: JSON.stringify(bookmarked).includes(
            'Rewritten synthetic report body',
          ),
          bookmarkOriginal:
            JSON.stringify(bookmarked).includes('Synthetic report'),
          bookmarkClosed: !bookmarked,
          overviewOriginal:
            version === 'current'
              ? JSON.stringify(lookup).includes('Synthetic report')
              : null,
          overviewClosed:
            version === 'current' ? lookup.status !== 'saved' : null,
          overviewRewrite:
            version === 'current'
              ? JSON.stringify(lookup).includes(
                  'Rewritten synthetic report body',
                )
              : null,
          overviewReplacement:
            version === 'older'
              ? JSON.stringify(lookup).includes('Distinct newer report')
              : null,
        };
        console.log(
          'REPORT_AVAILABILITY ' +
            JSON.stringify({ family: 'daily', version, state, actual }),
        );
        const open = shouldOpen(state);
        expect(await savedBodies(f.database)).toEqual(before);
        expect(actual).toEqual({
          ...readable(open, open && version === 'current'),
          bookmarkOffered: true,
          bookmarkRun: open ? id : null,
          bookmarkRewrite: false,
          bookmarkOriginal: open,
          bookmarkClosed: !open,
          overviewOriginal: version === 'current' ? open : null,
          overviewClosed: version === 'current' ? !open : null,
          overviewRewrite: version === 'current' ? false : null,
          overviewReplacement: version === 'older' ? true : null,
        });
      }),
  );
});

describe.each([
  ['health-summary', healthText],
  ['standalone-possibility', 'Saved possibility text'],
] as const)('%s', (id, text) => {
  test.each(availabilityCases)(
    'common Records and derived-result link policy: %s',
    state => {
      let before: Awaited<ReturnType<typeof savedBodies>>;
      return withSavedReports(
        async f => {
          await f.summaryStorage.prepareRetentionGuards();
          await setSavedReportState(f.db, id, 'standalone', state);
          before = await savedBodies(f.db);
        },
        async opened => {
          const actual = await readReportAvailability(
            opened.database,
            id,
            text,
          );
          console.log(
            'REPORT_AVAILABILITY ' +
              JSON.stringify({ family: id, state, actual }),
          );
          expect(await savedBodies(opened.database)).toEqual(before);
          const open = shouldOpen(state);
          expect(actual).toEqual(readable(open, open));
        },
      );
    },
  );
});
