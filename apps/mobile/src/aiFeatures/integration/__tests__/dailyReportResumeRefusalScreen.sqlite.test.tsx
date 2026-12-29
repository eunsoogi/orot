// The paused day comes first: its fixture mocks native modules for the rest.
import {
  openPausedReportDay,
  pausedReportModels,
  pauseReportDay,
} from '../testSupport/pausedReportDay';
import {
  act,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { t } from '../../../i18n';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../../../ragConversation/ConversationSessionsContext';
import * as sessionsModule from '../../../ragConversation/conversationSessions';
import {
  anotherModel,
  consentChanges,
  recordDeleted,
  type PausedReportChange,
} from '../testSupport/pausedReportChanges';

configure({ asyncUtilTimeout: 8000 });
afterEach(() => jest.restoreAllMocks());

const earlier = '앞에서 이미 표시한 합성 답변';
const cases: [string, string, PausedReportChange][] = [
  [
    'a deleted record',
    t('ragConversation.failureStaleEvidence'),
    recordDeleted,
  ],
  ['another model', t('ragConversation.unavailable'), anotherModel],
  [
    'withdrawn consent',
    t('ragConversation.failureConsentRequired'),
    consentChanges.withdrawn!,
  ],
  [
    'a stop',
    t('ragConversation.progressCancelled'),
    (_day, report) => report.sessions.cancel(1),
  ],
];

test.each(
  pausedReportModels.flatMap(kind =>
    cases
      .filter(([name]) => kind === 'cloud' || name !== 'withdrawn consent')
      .map(row => [kind, ...row] as const),
  ),
)(
  '%s: the conversation shows the reason of %s',
  async (kind, name, text, change) => {
    const day = await openPausedReportDay(kind);
    const create = sessionsModule.createConversationSessions;
    const button = () =>
      screen.queryByRole('button', { name: '작업 이어하기' });
    try {
      const report = await pauseReportDay(day, {
        shortcut: true,
        settle: update =>
          act(async () => {
            await update();
          }),
        beforeStart: async sessions => {
          sessions.setDraft(1, '앞서 물은 합성 질문');
          await sessions.send(1, async () => ({
            status: 'answer',
            answer: earlier,
            citations: [],
          }));
          jest
            .spyOn(sessionsModule, 'createConversationSessions')
            .mockReturnValueOnce(sessions)
            .mockImplementation(create);
          const isCurrent = () => true;
          const entry = Object.assign(() => true, {
            route: { isCurrent, subscribe: () => () => {} },
          });
          await render(
            <ConversationSessionsProvider>
              <ConversationScreen
                isEntryCurrent={entry}
                onBack={jest.fn()}
                onOpenSource={jest.fn()}
                onSend={jest.fn()}
              />
            </ConversationSessionsProvider>,
          );
          await screen.findByText(earlier);
        },
      });
      await waitFor(() => expect(button()).toBeTruthy());
      // Leaving, returning and locking replace nothing before the press.
      await act(async () => {
        report.phase('inactive');
        report.phase('background');
        report.phase('active');
      });
      expect(button()).toBeTruthy();
      await act(async () => report.lock());
      expect(button()).toBeTruthy();
      expect(screen.getByText(earlier)).toBeTruthy();
      await act(async () => report.unlock());
      expect(button()).toBeTruthy();
      expect(screen.getByText(earlier)).toBeTruthy();
      await act(async () => {
        await change(day, report);
      });
      if (name !== 'a stop') await fireEvent.press(button()!);
      await act(async () => {
        await report.pending;
      });
      expect(await screen.findByText(text)).toBeTruthy();
      expect(
        screen.queryByText(t('ragConversation.failureCancelled')),
      ).toBeNull();
      expect(screen.getByText(earlier)).toBeTruthy();
      expect(button()).toBeNull();
      expect(day.reports).toHaveLength(0);
    } finally {
      await screen.unmount();
      day.photos.close();
    }
  },
);
