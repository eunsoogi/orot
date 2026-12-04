import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import {
  historicalSummaryText as original,
  standaloneHealthSummaryFixture as fixture,
} from './standaloneHealthSummaryFixture';

/** Callers mock `openGeneratedReportReader` from '../readers'. */
/** Mounts the production detail destination over a real saved summary whose
 * guarded connection is shared with a synthetic Conversation. */
export async function mountedSavedReport() {
  const f = await fixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  await f.revise(85);
  jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
  const conversation = createConversationArtifactStorage(f.protectedDatabase);
  await conversation.createSession(
    syntheticTurn.sessionId,
    await conversation.currentGeneration(),
  );
  const scene = (active: boolean) => (
    <NavigationMotionContext.Provider value>
      <GeneratedReportDetailDestination active={active} row={f.row} />
    </NavigationMotionContext.Provider>
  );
  const ui = await render(scene(true));
  expect(await ui.findByText(original)).toBeVisible();
  return {
    f,
    ui,
    scene,
    async toolEvents(count: number) {
      for (let order = 1; order <= count; order++)
        await act(() =>
          conversation.appendToolEvent({
            ...syntheticTurn,
            event: { ...startedToolEvent, callId: `call-${order}`, order },
          }),
        );
    },
    async close() {
      await ui.unmount();
      AppState.currentState = previous;
      f.close();
    },
  };
}
