import '../../../test-support/mocks/deviceKeychain';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import {
  dailyBookmarkSelectionFixture,
  prepareOwnedDailyBookmarkFixtureSession,
} from '../../storage/testSupport/dailyBookmarkSelectionFixture';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { t } from '../../i18n';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { tellReportBookmark } from '../tellReportBookmark';
import type { ReadSavedHistoryDisplay } from '../conversationSavedHistoryDisplay';

jest.mock('../../memory/openSavedGeneratedReportReferences');
jest.mock('../tellReportBookmark');
const told = jest.mocked(tellReportBookmark);

const dates = ['2035-01-01', '2035-01-02'];
const readTwoReports: ReadSavedHistoryDisplay = async () => ({
  rows: dates.map(localDate => ({
    kind: 'answer' as const,
    id: `answer-${localDate}`,
    createdAt: date,
    question: `Synthetic question ${localDate}`,
    answer: `Synthetic answer ${localDate}`,
    dailyReport: {
      runId: `run-${localDate}`,
      revision: 1,
      identity: { key: `key-${localDate}`, localDate },
    } as never,
  })),
  nextCursor: null,
});
const command = '이 일일 보고서를 기억해줘.';
const input = () => screen.getByTestId('rag-conversation-input');
type Phases = ReturnType<typeof captureDisplayTransitions>;
type Moment =
  'while choosing' | 'while saving' | 'after an edit' | 'on a locked device';

/** Two Daily Summaries on screen, the typed save command and one chosen date. */
async function chooseReport(
  providerId: string,
  moment: Moment,
  leave: (app: Phases) => Promise<void>,
) {
  const app = captureDisplayTransitions();
  const f = await setup();
  await prepareOwnedDailyBookmarkFixtureSession(f.storage, providerId);
  let locked = false;
  const selection = dailyBookmarkSelectionFixture(
    f.storage,
    providerId,
    async () => !locked,
  );
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  told.mockReset().mockResolvedValue();
  let finishSave = () => {};
  const bookmarkDailyReport = jest.fn(
    async (_input: { artifactId: string; current: () => boolean }) => {
      if (moment === 'while saving')
        await new Promise<void>(resolve => {
          finishSave = resolve;
        });
      return _input.current();
    },
  );
  jest
    .mocked(openSavedGeneratedReportReferences)
    .mockReset()
    .mockResolvedValue({ bookmarkDailyReport } as never);
  const onSend = jest.fn();
  const view = await render(
    <ConversationSessionsProvider
      options={{
        ...selection.options,
        retention: createConversationSessionRetention({
          openStorage: async () => f.storage,
          createId: () => 'unused',
          now: () => date,
        }),
        restoreSession: async () => [],
        restoreSessionPage: async () => ({
          turns: [],
          taskCards: [],
          nextCursor: null,
        }),
        readSavedHistoryDisplay: readTwoReports,
      }}
    >
      <ConversationScreen
        onSend={onSend}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
      />
    </ConversationSessionsProvider>,
  );
  try {
    await screen.findByText(`Synthetic answer ${dates[1]}`);
    await fireEvent.changeText(input(), command);
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    if (moment !== 'while saving') await leave(app);
    if (moment === 'after an edit') {
      await fireEvent.changeText(input(), 'Something else.');
      await fireEvent.changeText(input(), command);
    }
    // The app never closes, replaces or repeats the question that is shown.
    expect(alert).toHaveBeenCalledTimes(1);
    expect(bookmarkDailyReport).not.toHaveBeenCalled();
    locked = moment === 'on a locked device';
    await pressAlertButton(alert, 1);
    if (moment === 'while saving') {
      await waitFor(() => expect(bookmarkDailyReport).toHaveBeenCalledTimes(1));
      await leave(app);
    }
    await act(async () => finishSave());
    return {
      titles: alert.mock.calls.map(([title]) => title),
      told: told.mock.calls.map(([, report, saved]) => [
        report.artifactId,
        saved,
      ]),
      choices: alert.mock.calls[0]?.[2]?.map(({ text }) => text),
      attempted: bookmarkDailyReport.mock.calls.map(
        ([call]) => call.artifactId,
      ),
      draft: input().props.value as string,
      requests: onSend.mock.calls.length + selection.generate.mock.calls.length,
    };
  } finally {
    await view.unmount();
    alert.mockRestore();
    selection.restore();
    f.close();
    app.restore();
  }
}

const everyModel = [
  ['on-device', apple.provider.id],
  ['cloud', 'chatgpt-plan:synthetic'],
] as const;
const leaveLockAndReturn = (app: Phases) =>
  exerciseDisplayTransitions(app, () =>
    expect(screen.getByText(`Synthetic answer ${dates[1]}`)).toBeTruthy(),
  );
const picker = t('savedMemory.generatedReportDaily');
const chosen = {
  // Choosing the date is the only question; the bubble tells the result.
  titles: [picker],
  told: [[`answer-${dates[1]}`, true]],
  choices: [...dates, t('savedMemory.close')],
  attempted: [`answer-${dates[1]}`],
  draft: '',
  requests: 0,
};

describe.each(everyModel)('%s model', (_, providerId) => {
  test('a chosen Daily Summary is saved without a second question', async () => {
    expect(
      await chooseReport(providerId, 'while choosing', async () => {}),
    ).toEqual(chosen);
  });

  test('leaving, locking and returning before choosing keeps the picker', async () => {
    expect(
      await chooseReport(providerId, 'while choosing', leaveLockAndReturn),
    ).toEqual(chosen);
  });

  test('locking after choosing but before the write refuses it even after unlock', async () => {
    expect(
      await chooseReport(providerId, 'while saving', leaveLockAndReturn),
    ).toEqual({
      ...chosen,
      told: [[`answer-${dates[1]}`, false]],
      draft: command,
    });
  });

  test('a chosen Daily Summary is not written on a locked device', async () => {
    expect(
      await chooseReport(providerId, 'on a locked device', leaveLockAndReturn),
    ).toEqual({
      ...chosen,
      told: [[`answer-${dates[1]}`, false]],
      attempted: [],
      draft: command,
    });
  });

  test('an edit under the open choice keeps the chosen save and the new text', async () => {
    expect(
      await chooseReport(providerId, 'after an edit', leaveLockAndReturn),
    ).toEqual({ ...chosen, draft: command });
  });
});
