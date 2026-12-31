import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { endedApp } from '../testSupport/endedApp';
import {
  askedAfterRead,
  askedBeforeFirstRequest,
  continueButton,
  places,
  restartedScreen,
  viewQuestion as question,
  type InterruptedAsk,
} from '../testSupport/endedAppScreen';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

const afterRead = askedAfterRead('health_overview', 'local-personal-records');
const asked: readonly [string, InterruptedAsk][] = [
  ['typed', askedBeforeFirstRequest()],
  ['suggested', askedBeforeFirstRequest(question, 'shortcut')],
  ['typed, and records were read', afterRead],
];
const cases = [
  ...pairRows(
    asked.flatMap(row => fileTurnModels.map(kind => [...row, kind] as const)),
    places,
  ).map(
    ([[name, ask, kind], place]) => [place, name, kind, ask, false] as const,
  ),
  ...places.map(
    place =>
      [
        place,
        'typed after a read with window metadata unavailable on restart',
        'cloud taking documents',
        afterRead,
        true,
      ] as const,
  ),
];
test.each(cases)(
  'a question of the %s conversation goes on after a restart, %s: %s',
  async (place, _name, kind, ask, missingWindow) => {
    const f = await endedApp(kind);
    try {
      const { app, view, identity } = await restartedScreen(
        f,
        ask,
        place,
        async () => {
          if (!missingWindow) return;
          const selected = await f.dependencies().selectedAi();
          // A previously admitted final request exists with no declarations.
          const { rows } = await f.database.execute(
            "SELECT input FROM conversation_operation_journal WHERE status='ready' AND operation_id LIKE 'model-%:call-%'",
          );
          expect(rows).toHaveLength(1);
          expect(
            JSON.parse(String(rows[0]!.input)).request.tools,
          ).toBeUndefined();
          f.now.selectedAi = async () => {
            const current = await f.dependencies().selectedAi();
            expect(current.selection).toEqual(selected.selection);
            expect(current.recipient).toBe(selected.recipient);
            return {
              ...current,
              option: { ...current.option, contextWindowTokens: undefined },
            };
          };
        },
      );
      await waitFor(() => expect(continueButton()).not.toBeNull());
      expect(screen.getAllByText(question)).toHaveLength(1);
      expect(app.requests).toEqual([]);
      const button = continueButton()!;
      await act(async () => {
        fireEvent.press(button);
        fireEvent.press(button);
      });
      expect(await screen.findByText(new RegExp(viewAnswer))).toBeTruthy();
      expect(app.requests).toHaveLength(1);
      if (missingWindow)
        expect(JSON.parse(app.requests[0]!).tools ?? []).toEqual([]);
      await waitFor(() => expect(continueButton()).toBeNull());
      expect(screen.getAllByText(question)).toHaveLength(1);
      expect(await app.storage.read(identity.requestId)).toMatchObject({
        sessionId: identity.sessionId,
        question,
      });
      expect((await f.lastRequest()).status).toBe('completed');
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

/** Each question with one save that the app offers for it. */
const offered = [
  ['typed', question, 'composer', conversationToolIds.currentStatement],
  ['suggested', question, 'shortcut', conversationToolIds.statedMemory],
  [
    'typed, with automatic memory on',
    '앞으로 답변은 간결하게 받고 싶어요.',
    'composer',
    conversationToolIds.ordinaryMemory,
  ],
] as const;
test.each(
  pairRows(offered, fileTurnModels).map(
    ([[name, ...rest], kind]) => [name, kind, ...rest] as const,
  ),
)(
  'the model gets exactly what it would have got without the restart, %s: %s',
  async (_name, kind, text, origin, save) => {
    const automaticMemory = save === conversationToolIds.ordinaryMemory;
    const whole = await endedApp(kind, { automaticMemory });
    let expected: string | undefined;
    try {
      const app = await whole.launch();
      await app.askText(text, origin);
      expected = app.requests.at(-1);
      expect(app.toolNames.at(-1)).toContain(save);
    } finally {
      await whole.close();
    }
    jest.restoreAllMocks();
    const f = await endedApp(kind, { automaticMemory });
    try {
      const ask = askedBeforeFirstRequest(text, origin);
      const { app, view } = await restartedScreen(f, ask);
      await waitFor(() => expect(continueButton()).not.toBeNull());
      await fireEvent.press(continueButton()!);
      await screen.findByText(new RegExp(viewAnswer));
      expect(app.requests).toEqual([expected]);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);
