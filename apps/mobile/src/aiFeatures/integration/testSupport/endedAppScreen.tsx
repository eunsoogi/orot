import {
  act,
  configure,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../../../ragConversation/ConversationSessionsContext';
import * as sessions from '../../../ragConversation/conversationSessions';
import type { endedApp } from './endedApp';

// Each case starts the app twice over a real database file. On a busy runner a
// step can take more than the default second. A step that never comes still fails.
configure({ asyncUtilTimeout: 8000 });

export type EndedApp = Awaited<ReturnType<typeof endedApp>>;
type App = Awaited<ReturnType<EndedApp['launch']>>;
/** Asks a question that the app stops on the way. */
export type InterruptedAsk = (f: EndedApp, app: App) => Promise<unknown>;

export const places = ['current', 'earlier'] as const;
export type Place = (typeof places)[number];
export const viewQuestion = 'What does this view say?';
export const continueButton = () =>
  screen.queryByTestId('conversation-earlier-continue');

/** Pauses before the model got anything. */
export const askedBeforeFirstRequest =
  (question = viewQuestion, origin?: 'composer' | 'shortcut'): InterruptedAsk =>
  (f, app) => {
    f.pauseBeforeFirstRequest();
    return app.askText(question, origin);
  };
/** Pauses once the model has read a view, before its next request. The warning
 * alone does it: leaving the app also ends a few protected reads. */
export const askedAfterRead =
  (view: string, tool: string): InterruptedAsk =>
  (f, app) => {
    f.runAt('next request', async () => {
      f.warn();
    });
    return app.askView({ tool, view });
  };

/** The Conversation screen of a started app, over what its file holds. */
export async function endedAppScreen(app: App) {
  const isCurrent = () => true;
  const entry = Object.assign(isCurrent, {
    route: { isCurrent, subscribe: () => () => {} },
  });
  function Screen() {
    return (
      <ConversationScreen
        isEntryCurrent={entry}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={app.service}
      />
    );
  }
  // The app has one store, which the provider keeps for the screen.
  jest
    .spyOn(sessions, 'createConversationSessions')
    .mockReturnValueOnce(app.store);
  return render(
    <ConversationSessionsProvider options={app.options}>
      <Screen />
    </ConversationSessionsProvider>,
  );
}

/** The app stops during the question, ends, and starts again. */
export async function restartedScreen(
  f: EndedApp,
  ask: InterruptedAsk,
  place: Place = 'current',
  between = async () => {},
) {
  ask(f, await f.launch()).catch(() => {});
  await waitFor(async () =>
    expect((await f.lastRequest()).status).toBe('interrupted'),
  );
  f.end();
  const { app } = await f.restart(async () => {
    await between();
    if (place === 'earlier') await f.selectAnotherModelAndBack();
  });
  const view = await endedAppScreen(app);
  const request = await f.lastRequest();
  if (!app.session().modelSelectionFailed)
    await screen.findByText(request.question);
  return { app, view, ...request };
}
/** No button appears, however long the check of the point takes. */
export async function noContinueButton(app: App, f: EndedApp) {
  const { identity } = await f.lastRequest();
  const ready = await app.options.coldResume!.readyToContinue(
    identity,
    new AbortController().signal,
  );
  await act(() => new Promise(resolve => setTimeout(resolve, 60)));
  expect([ready, continueButton()]).toEqual([undefined, null]);
}
