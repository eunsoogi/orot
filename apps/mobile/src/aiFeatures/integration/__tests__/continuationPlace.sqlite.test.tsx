import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { endedApp } from '../testSupport/endedApp';
import {
  askedAfterRead,
  askedBeforeFirstRequest,
  continueButton,
  endedAppScreen,
  places,
  restartedScreen,
  viewQuestion,
} from '../testSupport/endedAppScreen';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());
const later = 'What came later?';
const last = 'And what is the last one?';
const shown = () => waitFor(() => expect(continueButton()).not.toBeNull());
/** The questions and answers in the order of the screen. */
const transcript = () =>
  screen
    .getAllByText(new RegExp([viewQuestion, later, last, viewAnswer].join('|')))
    .map(item => String(item.props.children))
    .map(text => (text.includes(viewAnswer) ? 'answer' : text));

test.each(pairRows(places, fileTurnModels))(
  'the answer goes under its own question after a newer message, in the %s conversation: %s',
  async (place, kind) => {
    const f = await endedApp(kind);
    try {
      const { app, view, identity } = await restartedScreen(
        f,
        askedBeforeFirstRequest(),
        place,
      );
      await act(() => app.askText(later));
      expect(transcript()).toEqual([viewQuestion, later, 'answer']);
      await shown();
      const sent = app.requests.length;
      await fireEvent.press(continueButton()!);
      await waitFor(() =>
        expect(transcript()).toEqual([viewQuestion, 'answer', later, 'answer']),
      );
      expect(app.requests).toHaveLength(sent + 1);
      expect(app.requests.at(-1)).not.toContain(later);
      expect(await app.storage.read(identity.requestId)).toMatchObject({
        sessionId: identity.sessionId,
        question: viewQuestion,
      });
      await act(() => app.askText(last));
      const all = [viewQuestion, 'answer', later, 'answer', last, 'answer'];
      expect(transcript()).toEqual(all);
      const prompt = app.requests.at(-1)!;
      // It was asked before this start, so it stays in the session before.
      expect(prompt).not.toContain(viewQuestion);
      expect(prompt.split(later)).toHaveLength(2);
      await view.unmount();
      // The next start shows the same.
      const next = await f.restart();
      await endedAppScreen(next.app);
      await waitFor(() => expect(transcript()).toEqual(all));
      expect(continueButton()).toBeNull();
    } finally {
      await f.close();
    }
  },
);

test.each(fileTurnModels)(
  'a continued question keeps the turns it was asked with, and the next one starts a new session: %s',
  async kind => {
    const before = 'What came before?';
    const f = await endedApp(kind);
    try {
      const { app, view } = await restartedScreen(f, async (_, first) => {
        await first.askText(before);
        return askedBeforeFirstRequest()(f, first);
      });
      await act(() => app.askText(later));
      expect(app.requests.at(-1)).not.toContain(before);
      await shown();
      await fireEvent.press(continueButton()!);
      await waitFor(() => expect(app.requests.at(-1)).toContain(viewQuestion));
      const continued = app.requests.at(-1)!;
      expect(continued).toContain(before);
      expect(continued).not.toContain(later);
      await waitFor(async () =>
        expect((await f.usablePoints()).length).toBe(0),
      );
      // The next question waits until the continued answer is on the screen.
      await waitFor(() =>
        expect(transcript().slice(-4)).toEqual([
          viewQuestion,
          'answer',
          later,
          'answer',
        ]),
      );
      await act(() => app.askText(last));
      const next = app.requests.at(-1)!;
      expect(next).toContain(later);
      expect(next).not.toContain(before);
      expect(next).not.toContain(viewQuestion);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(places)(
  'another question that runs is not shown as the saved one, in the %s conversation',
  async place => {
    const f = await endedApp('on-device');
    try {
      const { app, view } = await restartedScreen(
        f,
        askedAfterRead('health_overview', 'local-personal-records'),
        place,
      );
      await shown();
      let reply = () => {};
      const held = new Promise<void>(resolve => {
        reply = resolve;
      });
      f.runAt('read', () => held);
      let done: Promise<unknown> = Promise.resolve();
      await act(async () => {
        done = app.askView({
          tool: 'local-personal-records',
          view: 'health_overview',
        });
      });
      await waitFor(() => expect(app.session().busy).toBe(true));
      expect(continueButton()).toBeDisabled();
      expect(screen.queryByTestId('conversation-earlier-stop')).toBeNull();
      await act(async () => {
        reply();
        await done;
      });
      await waitFor(() => expect(continueButton()).toBeEnabled());
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(places)(
  'leaving, returning and locking change nothing on screen, in the %s conversation',
  async place => {
    const f = await endedApp('on-device');
    try {
      const { app, view } = await restartedScreen(
        f,
        askedBeforeFirstRequest(),
        place,
      );
      await shown();
      const before = JSON.stringify(screen.toJSON());
      for (const step of ['leave', 'comeBack', 'lock', 'unlock'] as const) {
        await act(async () => {
          f.device[step]();
          await new Promise(resolve => setTimeout(resolve, 20));
        });
        expect(JSON.stringify(screen.toJSON())).toBe(before);
      }
      expect(app.requests).toEqual([]);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(places)(
  'an app that starts behind the lock screen shows the button once it is open, in the %s conversation',
  async place => {
    const f = await endedApp('on-device');
    try {
      const { app, view } = await restartedScreen(
        f,
        askedBeforeFirstRequest(),
        place,
        async () => {
          f.device.lock();
        },
      );
      expect(continueButton()).toBeNull();
      await act(async () => {
        f.device.unlock();
      });
      await shown();
      expect(app.requests).toEqual([]);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);

test.each(places)(
  'a first reply that was already shown stays with the continued question, in the %s conversation',
  async place => {
    const f = await endedApp('on-device');
    const opening = 'Synthetic first reply.';
    try {
      const { app, view } = await restartedScreen(
        f,
        (_, started) => {
          f.runAt('next request', async () => {
            const { identity, createdAt } = await f.lastRequest();
            const { requestId, sessionId, sessionVersion } = identity;
            await started.storage.writeReviewedOpening({
              id: requestId,
              sessionId,
              version: sessionVersion,
              createdAt,
              opening: { callId: 'approved', text: opening },
              current: () => true,
              signal: new AbortController().signal,
            });
            f.warn();
          });
          return started.askView({
            tool: 'local-personal-records',
            view: 'health_overview',
          });
        },
        place,
      );
      expect(screen.getAllByText(opening)).toHaveLength(1);
      await shown();
      await fireEvent.press(continueButton()!);
      await waitFor(() =>
        expect(transcript()).toEqual([viewQuestion, 'answer']),
      );
      expect(screen.getAllByText(opening)).toHaveLength(1);
      expect(app.requests).toHaveLength(1);
      await view.unmount();
    } finally {
      await f.close();
    }
  },
);
