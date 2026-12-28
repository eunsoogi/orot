import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/unlockedDevice';
import { render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  availabilityCases,
  savedBodies,
  setSavedReportState,
} from '../../storage/testSupport/savedReportAvailabilityFixture';
import { ConversationMessage } from '../ConversationMessage';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../conversationExecutionNative';

const artifactId = 'availability-health-card';
const summaryId = 'health-summary';
const sectionId = 'availability-health-section';
const proof = { current: () => true, confirmProtected: async () => true };

test.each([
  ...availabilityCases,
  'malformed',
  'missing',
  'wrong-owner',
] as const)(
  'archived Health Record Summary and exact bookmarks agree: %s',
  state => {
    let originalText: string;
    let before: Awaited<ReturnType<typeof savedBodies>>;
    let beforeArtifact: unknown;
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
    return withSavedReports(
      async f => {
        await f.summaryStorage.prepareRetentionGuards();
        const saved = { ...f.saved, id: summaryId };
        originalText = saved.analysis.hypotheses[0]!.summary;
        await f.save(artifactId, {
          providerId: saved.providerId,
          modelId: saved.modelId,
          healthSummary: { summaryId, window },
          answer: originalText,
        });
        const owner = createConversationArtifactStorage(
          f.db,
          db => db === f.db,
        );
        const lease = { id: 'selected', version: 0 };
        expect(
          await owner.bookmarkHealthSummary({
            artifactId,
            lease,
            current: proof.current,
          }),
        ).toBe(true);
        expect(
          await owner.bookmarkHealthSummarySection(
            { ...proof, artifactId, lease, revision: fingerprint(saved) },
            0,
            sectionId,
          ),
        ).toBe(sectionId);
        if (state === 'malformed' || state === 'wrong-owner') {
          await f.db.execute(
            state === 'malformed'
              ? "UPDATE symptom_summary_runs SET result_json=json_remove(result_json,'$.analysis') WHERE id=?"
              : "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.modelId','other-model') WHERE id=?",
            [summaryId],
          );
          await setSavedReportState(f.db, summaryId, 'standalone', 'receipt');
        } else if (state === 'missing') {
          await f.db.execute('DELETE FROM symptom_summary_runs WHERE id=?', [
            summaryId,
          ]);
        } else await setSavedReportState(f.db, summaryId, 'standalone', state);
        before = await savedBodies(f.db);
        beforeArtifact = (
          await f.db.execute(
            'SELECT result_json FROM conversation_artifacts WHERE id=?',
            [artifactId],
          )
        ).rows;
        expect(beforeArtifact).toHaveLength(1);
      },
      async opened => {
        const storage = opened.storage;
        const read = conversationSavedHistoryDisplayOption(async () => storage);
        const page = await read('selected', 0, new AbortController().signal);
        const row = page.rows.find(r => r.id === artifactId);
        expect(row).toBeDefined();
        const messages = row
          ? savedHistoryTranscript([{ row, questionId: -1, answerId: -2 }], [])
          : [];
        const answer = messages.find(m => m.role === 'assistant');
        if (!answer) throw new Error('Missing exact archived answer');
        const ui = await render(
          <ConversationMessage
            message={answer}
            onOpenSource={jest.fn()}
            onLinkError={jest.fn()}
          />,
        );
        try {
          const strict = await storage.readSavedHealthSummaryReference(
            artifactId,
            proof.current,
          );
          const bookmark =
            strict ??
            (await storage.readBookmarkedHistoricalHealthSummary(
              artifactId,
              proof.current,
              proof.confirmProtected,
            ));
          const section = await storage.readBookmarkedHealthSummarySection(
            sectionId,
            proof,
          );
          const actual = {
            cardOriginal:
              ui.queryAllByText(originalText, { exact: false }).length > 0,
            cardRewrite:
              ui.queryAllByText('Rewritten synthetic report body', {
                exact: false,
              }).length > 0,
            cardUnavailable:
              ui.queryAllByText(
                t('ragConversation.conversation.historyUnavailable'),
              ).length > 0,
            bookmarkOriginal: JSON.stringify(bookmark).includes(originalText),
            bookmarkClosed: !bookmark,
            sectionOriginal: JSON.stringify(section).includes(originalText),
            sectionClosed: !section,
          };
          console.log(
            'REPORT_AVAILABILITY ' +
              JSON.stringify({ family: 'health-summary', state, actual }),
          );
          expect(await savedBodies(opened.database)).toEqual(before);
          expect(
            (
              await opened.database.execute(
                'SELECT result_json FROM conversation_artifacts WHERE id=?',
                [artifactId],
              )
            ).rows,
          ).toEqual(beforeArtifact);
          const open =
            state === 'intact' ||
            state === 'period-only' ||
            state === 'receipt';
          const expected = {
            cardOriginal: open,
            cardRewrite: false,
            cardUnavailable: !open,
            bookmarkOriginal: open,
            bookmarkClosed: !open,
            sectionOriginal: open,
            sectionClosed: !open,
          };
          expect(actual).toMatchObject(
            state === 'wrong-owner'
              ? {
                  cardOriginal: false,
                  cardRewrite: false,
                  cardUnavailable: true,
                }
              : expected,
          );
        } finally {
          await ui.unmount();
        }
      },
    ).finally(() => {
      AppState.currentState = phase;
    });
  },
);
