import { fireEvent, render, screen } from '@testing-library/react-native';
import { DeviceEventEmitter, ScrollView } from 'react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => undefined,
  }),
}));

test('keeps the expanded Memory list mounted in its original scroll host across app return', async () => {
  const app = captureDisplayTransitions();
  const commits = monitorDisplayCommits();
  const scrollTo = jest
    .spyOn(ScrollView.prototype, 'scrollTo')
    .mockImplementation(() => undefined);
  const rows = Array.from({ length: 21 }, (_, index) => ({
    id: 'synthetic-' + index,
    text: 'Synthetic memory ' + index,
    kind: 'preference' as const,
    createdAt: 1000,
    provenance: { sourceIds: [], reviewState: 'user_confirmed' as const },
  }));
  let finish!: (value: typeof rows) => void;
  const load = jest
    .fn()
    .mockResolvedValueOnce(rows)
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
  let available = true;
  const owner = {
    isRetained: () => true,
    isCurrent: () => available,
    subscribe(changed: () => void) {
      const sub = DeviceEventEmitter.addListener(
        'ConversationExecutionChanged',
        event => {
          if (event.kind !== 'protectedData') return;
          available = event.available;
          changed();
        },
      );
      return () => sub.remove();
    },
  };
  const view = await render(
    <NavigationRouteScrollView>
      <SavedMemoryBrowser load={load} ownership={owner} />
    </NavigationRouteScrollView>,
    { wrapper: commits.wrapper },
  );
  try {
    await fireEvent.press(await screen.findByText('더 보기'));
    expect(screen.getByText('Synthetic memory 20')).toBeTruthy();
    const host = screen.getByTestId('navigation-route-scroll');
    await fireEvent.scroll(host, {
      nativeEvent: { contentOffset: { x: 0, y: 425 } },
    });
    const lastRow = screen.getByText('Synthetic memory 20');
    const stable = () => {
      expect(screen.getByText('Synthetic memory 20')).toBe(lastRow);
      expect(screen.getByTestId('navigation-route-scroll')).toBe(host);
      expect(scrollTo).not.toHaveBeenCalled();
      expect(load).toHaveBeenCalledTimes(1);
      expect(finish).toBeUndefined();
    };
    commits.watch(stable);
    await exerciseDisplayTransitions(app, phase => {
      if (phase === 'lock' || phase === 'unlock')
        expect(available).toBe(phase === 'unlock');
      stable();
    });
  } finally {
    commits.stop();
    await view.unmount();
    app.restore();
    scrollTo.mockRestore();
  }
});
