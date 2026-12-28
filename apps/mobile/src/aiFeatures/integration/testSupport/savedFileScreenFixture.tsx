import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { SqlDatabase } from '@orot/storage';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { mockDirectPhotoAppState } from '../../../ragConversation/testSupport/mockDirectPhotoAppState';
import { DailyReportSourceSheetScopeProvider } from '../DailyReportSourceSheetScope';
import {
  fileQuestion,
  launchFileConversation,
  type FileConversation,
} from './savedFileConversationFixture';
import { fileTurnText } from './selectedFileTurnFixture';
import type { FileTurnModel } from './selectedFileTurnModels';

export const unavailableText = '이 파일의 본문은 여기에 표시할 수 없어요.';

/** The mounted Conversation screen over the app's own session options and a
 * real database, after one answered question about a file. */
export async function mountFileConversation(
  kind: FileTurnModel,
  database: SqlDatabase,
  /** Runs before the screen and the question, for a turn whose save must fail or
   * a device that is locked later. `movePhase` changes the state of the app. */
  prepare?: (
    app: FileConversation,
    movePhase: ReturnType<typeof mockDirectPhotoAppState>['phase'],
  ) => void | Promise<void>,
  sharedSettings?: {
    filePorts: NonNullable<
      Parameters<typeof launchFileConversation>[2]
    >['filePorts'];
    render: (screen: ReactNode, app: FileConversation) => ReactNode;
    screen: (app: FileConversation) => ReactNode;
    beforeAsk?: () => Promise<void>;
  },
) {
  const state = mockDirectPhotoAppState();
  const app = await launchFileConversation(kind, database, {
    filePorts: sharedSettings?.filePorts,
  });
  await prepare?.(app, state.phase);
  app.store.dispose();
  const owner = Object.assign(() => true, {
    route: { isCurrent: () => true, subscribe: () => () => {} },
  });
  let store!: ConversationSessions;
  function Screen() {
    store = useConversationSessions();
    if (sharedSettings) return sharedSettings.screen(app);
    return (
      <ConversationScreen
        onBack={() => {}}
        onOpenSource={() => {}}
        onSend={app.service}
      />
    );
  }
  const view = await render(
    <DailyReportSourceSheetScopeProvider owner={owner}>
      {sharedSettings ? (
        sharedSettings.render(<Screen />, app)
      ) : (
        <ConversationSessionsProvider options={app.options}>
          <Screen />
        </ConversationSessionsProvider>
      )}
    </DailyReportSourceSheetScopeProvider>,
  );
  const session = () => {
    const { activeId, sessions } = store.getSnapshot();
    return sessions.find(item => item.id === activeId)!;
  };
  /** Lets storage reads finish; fails instead of waiting without an end. */
  const settle = async () => {
    for (let turn = 0; turn < 200; turn++) {
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 5));
      });
      const { busy, restoring, retryingSave, modelSelectionPending } =
        session();
      const pending =
        busy || restoring || retryingSave || modelSelectionPending;
      if (turn > 2 && !pending) return;
    }
    throw new Error('The conversation did not settle.');
  };
  await act(() => store.synchronizeModel());
  await settle();
  await sharedSettings?.beforeAsk?.();
  if (sharedSettings) await settle();
  await act(async () => {
    await app.ask('txt', fileQuestion, undefined, store);
  });
  await settle();
  return {
    ...app,
    store,
    session,
    settle,
    /** Presses the file source and reads what its sheet shows. */
    async openSource() {
      await fireEvent.press(
        screen.getByTestId('conversation-local-file-source'),
      );
      await settle();
      const shown = [fileTurnText, unavailableText].filter(text =>
        screen.queryByText(text),
      );
      await fireEvent(
        screen.getByTestId('conversation-personal-source-sheet'),
        'requestClose',
      );
      return shown;
    },
    async close() {
      await view.unmount();
      state.restore();
    },
  };
}
export type MountedFileConversation = Awaited<
  ReturnType<typeof mountFileConversation>
>;
