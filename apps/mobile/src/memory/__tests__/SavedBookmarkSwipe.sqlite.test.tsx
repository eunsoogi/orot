import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { bindSavedBookmarkRemoval } from '../savedBookmarkRemovalTarget';
import {
  mkdtempSync,
  rmSync,
  join,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, PanResponder, Platform } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { readSavedBookmarkRemovalCatalog } from '../savedBookmarkRemoval';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

test.each([
  ['answer', 'prepared'],
  ['answer', 'retired'],
  ['generated', 'prepared'],
  ['generated', 'retired'],
] as const)(
  'the first Saved Memory browse unlinks the exact %s after %s admission',
  async (family, admission) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const oldPhase = AppState.currentState;
    AppState.currentState = 'active';
    const dir = mkdtempSync(join(tmpdir(), 'orot-cold-bookmark-swipe-'));
    const path = join(dir, 'saved.sqlite');
    const f = await healthContextFixture(undefined, path);
    let owner = guardedNativeDatabase(f.database);
    let storage = createConversationArtifactStorage(owner);
    let reopened:
      ReturnType<typeof createHealthEvidenceTestDatabase> | undefined;
    let seedClosed = false;
    const original = {
      id: 'synthetic-answer',
      sessionId: 'synthetic-owner',
      sessionVersion: 0,
      createdAt: '2026-11-25T00:00:00.000Z',
      question: 'Synthetic question',
    };
    const summaryId = 'cold-generated-possibility';
    const target =
      family === 'answer'
        ? 'conversation-answer:' + original.id
        : 'generated-disease-report:' + summaryId;
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await storage.createSession(
        original.sessionId,
        await storage.currentGeneration(),
      );
      await storage.startRequest(original);
      await storage.append({
        ...original,
        providerId: 'synthetic',
        modelId: 'synthetic',
        answer: 'Synthetic original',
        status: 'complete',
        sources: f.saved.sources,
      });
      await storage.startRequest({
        ...original,
        id: 'synthetic-request',
        createdAt: '2026-11-25T00:00:01.000Z',
      });
      const pin = await storage.prepareAnswerMemory({
        id: original.id,
        owner: { id: original.sessionId, version: 0 },
        currentRequestId: 'synthetic-request',
        current: () => true,
      });
      expect(await pin?.commit()).toBe(true);
      if (family === 'generated') {
        const summaries = createSymptomSummaryStorage(owner);
        await summaries.append({
          ...f.saved,
          id: summaryId,
          analysis: {
            hypotheses: f.saved.analysis.hypotheses.map(item => ({
              ...item,
              uncertainty: 'Synthetic uncertainty, not a diagnosis.',
            })),
          },
        });
        const originalSummary = await summaries.read(summaryId);
        expect(originalSummary).toBeDefined();
        expect(
          await storage.bookmarkDiseasePossibilities({
            id: summaryId,
            revision: fingerprint(originalSummary),
            current: () => true,
          }),
        ).toBe(true);
      }

      f.close();
      seedClosed = true;
      reopened = createHealthEvidenceTestDatabase(path);
      owner = guardedNativeDatabase(reopened.database);
      await completeCanonicalLocalStorageSetup(
        owner,
        createRecordRepository(owner),
        () => true,
      );
      storage = createConversationArtifactStorage(
        owner,
        value => value === owner,
      );
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(value => value === owner);
      jest.mocked(conversationExecutionNative).mockReturnValue({
        currentPhase: () => 'active',
        bridgeAvailable: true,
        end() {},
        begin: async () => false,
        isActive: async () => false,
        protectedDataAvailable: async () => true,
        subscribe: () => () => {},
      });
      let reportReads = 0;
      const load = async () => {
        const admitted = await readSavedBookmarkRemovalCatalog(
          owner,
          () => true,
          async () => {
            reportReads++;
            if (reportReads === 1) {
              // The canonical owner already prepared Archive. A second route
              // entering should not retire this cohort unless another writer commits.
              await ensureConversationArtifactSchema(owner);
              if (admission === 'retired')
                await owner.execute(
                  'CREATE TABLE synthetic_other_writer (id INTEGER)',
                );
            }
            return storage.listSavedGeneratedReportReferences();
          },
          storage.listSavedConversationAnswers,
        );
        return (
          family === 'answer' ? admitted.answers : admitted.generated
        ).map(row => {
          const result = {
            sourceKind:
              family === 'answer'
                ? ('saved_conversation_answer' as const)
                : ('saved_generated_report' as const),
            id: target,
            artifactId: row.artifactId,
            text: 'Synthetic bookmark',
            createdAt: Date.parse(row.savedAt),
          };
          bindSavedBookmarkRemoval(result, row.unlinkBookmark);
          return result;
        });
      };
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const pan = jest.spyOn(PanResponder, 'create');
      view = await render(
        <SavedMemoryBrowser
          load={load}
          ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        />,
      );
      await screen.findByTestId('saved-memory-entry-' + target);
      await screen.findByTestId('saved-memory-swipe-' + target);
      expect(reportReads).toBe(admission === 'retired' ? 2 : 1);
      const handlers = pan.mock.calls.at(-1)![0];
      type Release = NonNullable<typeof handlers.onPanResponderRelease>;
      const gesture = {
        dx: -92,
        dy: 1,
        numberActiveTouches: 1,
      } as Parameters<Release>[1];
      const event = {} as Parameters<Release>[0];
      await act(() => {
        handlers.onPanResponderGrant?.(event, gesture);
        handlers.onPanResponderMove?.(event, gesture);
        handlers.onPanResponderRelease?.(event, gesture);
      });
      expect(alert).not.toHaveBeenCalled();
      await fireEvent.press(
        await screen.findByTestId('saved-memory-delete-' + target),
      );
      expect(await storage.listSavedConversationAnswers()).toHaveLength(1);
      const buttons = alert.mock.calls.at(-1)?.[2];
      await act(async () => {
        buttons?.find(button => button.style === 'destructive')?.onPress?.();
      });
      await waitFor(() =>
        expect(screen.queryByTestId('saved-memory-entry-' + target)).toBeNull(),
      );
      if (family === 'answer')
        expect(await storage.listSavedConversationAnswers()).toHaveLength(0);
      else {
        expect(await storage.listSavedGeneratedReportReferences()).toHaveLength(
          0,
        );
        expect(
          await createSymptomSummaryStorage(owner).read(summaryId),
        ).not.toBeNull();
      }
      expect(
        (
          await owner.execute(
            'SELECT id FROM conversation_artifacts WHERE id=?',
            [original.id],
          )
        ).rows,
      ).toEqual([{ id: original.id }]);
    } finally {
      await view?.unmount();
      if (!seedClosed) f.close();
      reopened?.close();
      rmSync(dir, { recursive: true, force: true });
      AppState.currentState = oldPhase;
      jest.restoreAllMocks();
    }
  },
);
