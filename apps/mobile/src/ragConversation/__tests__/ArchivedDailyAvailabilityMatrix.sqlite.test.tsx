import '../../../test-support/mocks/conversationExecution';
import { render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { conversationDailyReportText } from '../../aiFeatures/integration/conversationDailyReportText';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import {
  savedBodies,
  setSavedReportState,
  type AvailabilityCase,
} from '../../storage/testSupport/savedReportAvailabilityFixture';
import { dailyReportSectionDisplay } from '../dailyReportSectionDisplay';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { ConversationMessage } from '../ConversationMessage';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { t } from '../../i18n';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { createNavigationController } from '../../navigation/navigationController';

type ArchiveCase =
  | AvailabilityCase
  | 'malformed'
  | 'missing'
  | 'wrong-revision'
  | 'wrong-identity';
const cases: ArchiveCase[] = [
  'intact',
  'period-only',
  'receipt',
  'time-mismatch',
  'mark-without-receipt',
  'rewrite',
  'malformed',
  'missing',
  'wrong-revision',
  'wrong-identity',
];

describe.each(['current', 'older'] as const)(
  'archived daily Conversation card %s',
  version => {
    test.each(cases)('fresh exact original read: %s', state =>
      withReopenableDatabase(async f => {
        const phase = AppState.currentState;
        AppState.currentState = 'active';
        jest.mocked(conversationExecutionNative).mockReturnValue({
          bridgeAvailable: true,
          currentPhase: () => 'active',
          protectedDataAvailable: async () => true,
          subscribe: () => () => {},
          begin: jest.fn(),
          end: jest.fn(),
          isActive: jest.fn(),
        });
        try {
          const { candidate } = await dailyReportRecoveryFixture(f.database);
          const daily = createDailyReportStorage(f.database);
          expect(await daily.save(candidate)).toEqual({ status: 'saved' });
          const saved = await daily.lookup(candidate.context.identity);
          if (saved.status !== 'saved')
            throw new Error('Missing exact synthetic daily row');
          const storage = createConversationArtifactStorage(f.database);
          const sessionId = 'archived-daily-availability';
          const artifact = 'daily-card';
          await storage.createSession(
            sessionId,
            await storage.currentGeneration(),
          );
          const turn = {
            id: artifact,
            sessionId,
            createdAt: '2035-01-01T12:02:00.000Z',
            question: 'Synthetic daily question',
            answer: conversationDailyReportText(saved),
            providerId: 'local',
            modelId: 'fixture',
            status: 'complete' as const,
            dailyReport: {
              identity: candidate.context.identity,
              runId: saved.runId,
              revision: saved.revision,
            },
            dailyReportSections: dailyReportSectionDisplay(saved),
            sources: [],
            citations: [],
          };
          await storage.startRequest({
            id: artifact,
            question: turn.question,
            sessionId,
            sessionVersion: 0,
            createdAt: turn.createdAt,
          });
          await storage.append(turn);
          if (version === 'older')
            expect(
              await daily.save({
                ...candidate,
                runId: 'archived-daily-newer',
                mode: { kind: 'revise', expectedRunId: saved.runId },
                result: {
                  ...candidate.result,
                  report: {
                    ...candidate.result.report,
                    generatedAt: '2035-01-01T12:03:00Z',
                    observations: candidate.result.report.observations.map(
                      c => ({ ...c, text: 'Distinct newer report' }),
                    ),
                  },
                },
              }),
            ).toEqual({ status: 'saved' });
          if (state === 'malformed') {
            await f.database.execute(
              "UPDATE symptom_summary_runs SET result_json=json_remove(result_json,'$.lineage') WHERE id=?",
              [saved.runId],
            );
            await setSavedReportState(
              f.database,
              saved.runId,
              'daily',
              'receipt',
            );
          } else if (state === 'missing') {
            await f.database.execute(
              'DELETE FROM symptom_summary_runs WHERE id=?',
              [saved.runId],
            );
          } else if (state === 'wrong-revision' || state === 'wrong-identity') {
            await f.database.execute(
              state === 'wrong-revision'
                ? 'UPDATE daily_report_revisions SET revision=revision+10 WHERE run_id=?'
                : "UPDATE daily_report_revisions SET identity_key='synthetic-other-day' WHERE run_id=?",
              [saved.runId],
            );
          } else
            await setSavedReportState(f.database, saved.runId, 'daily', state);
          const before = await savedBodies(f.database);
          const artifactBytes = async () =>
            (
              await f.database.execute(
                'SELECT result_json FROM conversation_artifacts WHERE id=?',
                [artifact],
              )
            ).rows;
          const untouched = await artifactBytes();
          expect(untouched).toHaveLength(1);
          f.reopen();
          const reopened = createConversationArtifactStorage(f.database);
          const read = conversationSavedHistoryDisplayOption(
            async () => reopened,
          );
          const page = await read(sessionId, 0, new AbortController().signal);
          const row = page.rows.find(r => r.id === artifact);
          expect(row).toBeDefined();
          const message = savedHistoryTranscript(
            [{ row: row!, questionId: -1, answerId: -2 }],
            [],
          ).find(item => item.role === 'assistant');
          expect(message).toBeDefined();
          const navigation = createNavigationController('conversation');
          const key = navigation.getSnapshot().currentRoute.key;
          const current = () =>
            navigation.getSnapshot().currentRoute.key === key;
          const owner = Object.assign(current, {
            route: { isCurrent: current, subscribe: navigation.subscribe },
          });
          const resolver = jest.fn(async () => ({ status: 'stale' as const }));
          const ui = await render(
            <DailyReportSourceResolverContext.Provider value={resolver}>
              <DailyReportSourceSheetScopeProvider owner={owner}>
                <ConversationMessage
                  message={message!}
                  onOpenSource={jest.fn()}
                  onLinkError={jest.fn()}
                />
              </DailyReportSourceSheetScopeProvider>
            </DailyReportSourceResolverContext.Provider>,
          );
          try {
            const actual = {
              originalText:
                ui.queryAllByText('Synthetic report', { exact: false }).length >
                0,
              newerText:
                ui.queryAllByText('Distinct newer report', { exact: false })
                  .length > 0,
              rewrittenText:
                ui.queryAllByText('Rewritten synthetic report body', {
                  exact: false,
                }).length > 0,
              unavailable:
                ui.queryAllByText(
                  t('ragConversation.conversation.historyUnavailable'),
                ).length > 0,
              storedProse: message!.content.includes('Synthetic report'),
              sourceAction: !!ui.queryByTestId(
                'rag-conversation-message--2-report-sources',
              ),
            };
            console.log(
              'REPORT_ARCHIVED_DAILY ' +
                JSON.stringify({ version, state, actual }),
            );
            expect(resolver).not.toHaveBeenCalled();
            expect(await artifactBytes()).toEqual(untouched);
            expect(await savedBodies(f.database)).toEqual(before);
            const open =
              state === 'intact' ||
              state === 'period-only' ||
              state === 'receipt';
            expect(actual).toMatchObject({
              originalText: open,
              newerText: false,
              rewrittenText: false,
              unavailable: !open,
              storedProse: open,
              sourceAction: open,
            });
          } finally {
            await ui.unmount();
          }
        } finally {
          AppState.currentState = phase;
        }
      }),
    );
  },
);
