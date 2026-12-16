import '../../../test-support/mocks/conversationExecution';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { installProtection } from './testSupport/overviewPossibilityFixture';

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

test.each([
  'older retained',
  'older removed',
  'last removed with hint',
  'last removed without hint',
  'protected data denied',
  'selected body missing',
] as const)(
  'the saved Summary card distinguishes a stale page from durable selection outcomes: %s',
  async mode => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const scene = installOverviewNativeSceneFixture();
    const protection = installProtection(true);
    const f = await overviewHealthSummaryFixture();
    const options = f.services.conversationSessionOptions!;
    const original = createConversationSessions(options());
    let restored: ReturnType<typeof createConversationSessions> | undefined;
    let unmount: (() => Promise<void>) | undefined;
    const resolveArchivedCitation = jest.fn(async () => undefined);
    const props = {
      active: true,
      services: { ...f.services, resolveArchivedCitation },
      openStorage: async () =>
        createOverviewHealthSummaryStorage(
          f.database,
          f.artifactStorage,
          owner => owner === f.database,
        ),
      onOpenSource: jest.fn(),
      onLinkError: jest.fn(),
    };
    try {
      await original.synchronizeModel();
      ({ unmount } = await render(<Mounted {...props} store={original} />));
      const create = await screen.findByTestId(
        'overview-artifact-health-summary-create',
      );
      await waitFor(() => expect(create).toBeEnabled());
      await fireEvent.press(create);
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      const snapshot = original.getSnapshot();
      const lease = original.savedReportLease(snapshot.activeId)!;
      const live = snapshot.sessions
        .find(row => row.id === snapshot.activeId)!
        .messages.find(row => row.healthSummary)!;
      const older = await f.artifactStorage.read(live.retainedTurnId!);
      if (!older?.healthSummary)
        throw new Error('Missing committed summary fixture');
      const [pageRow] = await f.artifactStorage.readSessionPresentationMany(
        lease.id,
        lease.version,
        [older.id],
      );
      if (pageRow?.status !== 'complete' || !pageRow.healthSummary)
        throw new Error('Missing archived projection fixture');
      await unmount();
      unmount = undefined;
      const hasHint = mode !== 'last removed without hint';
      restored = createConversationSessions({
        ...options(),
        // A history page captured before another saved turn completed.
        readSavedHistoryDisplay: async () => ({
          rows: hasHint
            ? [
                {
                  kind: 'answer',
                  id: pageRow.id,
                  createdAt: pageRow.createdAt,
                  question: pageRow.question,
                  answer: pageRow.answer,
                  healthSummary: pageRow.healthSummary,
                },
              ]
            : [],
          nextCursor: null,
        }),
      });
      const selected = await restored.attachExisting(
        lease.id,
        lease.version,
        older.createdAt,
      );
      expect(
        restored.getSnapshot().sessions.find(row => row.id === selected)
          ?.savedHistoryDisplay?.[0]?.row.id,
      ).toBe(hasHint ? older.id : undefined);
      const hasNewer = mode === 'older retained' || mode === 'older removed';
      const lastRemoved = mode === 'last removed with hint' || !hasHint;
      const latest = {
        id: 'synthetic-newer-summary-turn',
        sessionId: lease.id,
        sessionVersion: lease.version,
        createdAt: new Date(Date.parse(older.createdAt) + 1000).toISOString(),
        question: older.question,
      };
      if (hasNewer) {
        await f.artifactStorage.startRequest(latest);
        await f.artifactStorage.append({ ...older, ...latest });
      }
      if (mode === 'older removed' || lastRemoved)
        await f.database.execute(
          'DELETE FROM conversation_artifacts WHERE id = ?',
          [older.id],
        );
      if (mode === 'protected data denied')
        protection.probe.mockResolvedValue(false);
      if (mode === 'selected body missing')
        await f.database.execute(
          'DELETE FROM symptom_summary_runs WHERE id = ?',
          [older.healthSummary.summaryId],
        );
      ({ unmount } = await render(<Mounted {...props} store={restored} />));
      if (mode === 'protected data denied') {
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
        expect(f.synthesize).toHaveBeenCalledTimes(1);
        return;
      }
      if (!hasNewer) {
        const empty =
          '아직 저장된 건강 기록 요약이 없어요. 기록의 주요 내용을 요약해 만들 수 있어요.';
        const error = /저장한 원본이나 연결을 확인할 수 없어요/;
        expect(
          await screen.findByText(lastRemoved ? empty : error),
        ).toBeVisible();
        expect(screen.queryByText(lastRemoved ? error : empty)).toBeNull();
        expect(
          screen.queryByRole('button', { name: '다시 불러오기' }),
        ).toBeNull();
        expect(
          screen.getByTestId('overview-artifact-health-summary-create'),
        ).toBeEnabled();
        expect(screen.queryByTestId('health-summary-card')).toBeNull();
        expect(f.synthesize).toHaveBeenCalledTimes(1);
        return;
      }
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      await fireEvent.press(
        screen.getByTestId(
          'overview-artifact-health-summary-section-0-citation-0',
        ),
      );
      await waitFor(() =>
        expect(resolveArchivedCitation).toHaveBeenCalledWith(
          expect.objectContaining({
            turnId: latest.id,
            createdAt: latest.createdAt,
            sessionId: lease.id,
          }),
          0,
          expect.anything(),
        ),
      );
      expect(f.synthesize).toHaveBeenCalledTimes(1);
    } finally {
      await unmount?.();
      restored?.dispose();
      original.dispose();
      scene.restore();
      AppState.currentState = phase;
      f.close();
    }
  },
);
