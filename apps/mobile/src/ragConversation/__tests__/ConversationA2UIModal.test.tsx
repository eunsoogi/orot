import { observeModalCompactAfterDetach } from '../../layout/testSupport/modalCompactOwnerFixture';
import '../../../test-support/mocks/safeArea';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import '../../../test-support/mocks/conversationExecution';
import { a2uiAnswerContract } from '../testSupport/a2uiAnswerContract';
import type { TaskResponderInput } from '@orot/agent-runtime';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';
import { topActionLine } from '../../layout/floatingTopActionGeometry';
import { ConversationA2UISurface } from '../ConversationA2UISurface';
import { conversationA2UICatalog } from '../conversationA2UI';
import { ConversationA2UILocalDraftOwner } from '../conversationA2UILocalDraftOwner';
import { withConversationA2UIFrameSequence } from '../conversationA2UIFrameSequence';
import { withConversationA2UIModal } from '../conversationA2UIModalTask';
import {
  restoreConversationA2UILayout,
  storeConversationA2UILayout,
} from '../conversationA2UIArchive';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';

const answer = '세부 사항 열기\n검증된 내용';
const frame = (modal: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: '1.0',
    createSurface: {
      surfaceId: 'orot:response:draft',
      catalogId: conversationA2UICatalog,
      components: [
        {
          id: 'root',
          component: 'Modal',
          trigger: 'trigger',
          content: 'panel',
          ...modal,
        },
        { id: 'trigger', component: 'Text', text: '세부 사항 열기' },
        { id: 'panel', component: 'Text', text: '검증된 내용' },
      ],
    },
  });

const base = a2uiAnswerContract();
const oldTask = withConversationA2UIFrameSequence(base, () => true, '31');
const task = withConversationA2UIModal(oldTask);

function select(raw: string[], responder = task) {
  const result = responder.validateResult({ answer, a2uiFrames: raw }, {
    request: 'Synthetic request',
  } as TaskResponderInput);
  return result.status === 'valid' ? result.value.a2uiPresentation : undefined;
}

it('admits only the v32 final static trigger/content shape', () => {
  expect(select([frame()])).toBeDefined();
  expect(select([frame()], oldTask)).toBeUndefined();
  for (const bad of [
    { nativeAction: 'forged' },
    { trigger: 'root' },
    { content: 'trigger' },
    { content: 'missing' },
    { trigger: { '@path': '/dynamic' } },
  ])
    expect(select([frame(bad)])).toBeUndefined();
  expect(select([frame(), frame()])).toBeUndefined();
});

it('opens only from an exact live tap, closes on retirement, and restores inline', async () => {
  const root = select([frame()])!;
  const listeners = new Set<() => void>();
  const nativeListeners = new Set<
    (event: ConversationExecutionEvent) => void
  >();
  let current = true;
  const owner = {
    surface: (node: typeof root) =>
      current && node === root ? 'orot:1:2' : undefined,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const protectedDataAvailable = jest.fn(async (): Promise<boolean> => true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    end: () => {},
    isActive: async () => false,
    protectedDataAvailable,
    subscribe(listener) {
      nativeListeners.add(listener);
      return () => {
        nativeListeners.delete(listener);
      };
    },
  });
  const tree = (node: typeof root) => (
    <ConversationA2UILocalDraftOwner.Provider value={owner}>
      <ConversationA2UISurface root={node} />
    </ConversationA2UILocalDraftOwner.Provider>
  );
  const ui = await render(tree(root));
  expect(screen.queryByText('검증된 내용')).toBeNull();
  await fireEvent.press(screen.getByTestId('conversation-a2ui-open-modal'));
  expect(await screen.findByText('검증된 내용')).toBeTruthy();
  // The shared line of the top buttons, over the scrolled panel.
  expect(screen.getByTestId('floating-modal-action-overlay')).toHaveStyle({
    position: 'absolute',
    right: 20,
    top: topActionLine(PixelRatio.getFontScale()) - 22,
  });
  await fireEvent.press(screen.getByTestId('conversation-a2ui-close-modal'));
  expect(screen.queryByText('검증된 내용')).toBeNull();

  // Owner retirement while the sheet is open closes it.
  await fireEvent.press(screen.getByTestId('conversation-a2ui-open-modal'));
  expect(await screen.findByText('검증된 내용')).toBeTruthy();
  await act(() => {
    current = false;
    listeners.forEach(listener => listener());
  });
  expect(screen.queryByTestId('conversation-a2ui-close-modal')).toBeNull();
  current = true;
  await act(() => listeners.forEach(listener => listener()));
  await fireEvent.press(screen.getByTestId('conversation-a2ui-open-modal'));
  expect(await screen.findByText('검증된 내용')).toBeTruthy();
  // A lock notification keeps the open sheet; no protection probe is asked.
  await act(() => {
    [...nativeListeners].forEach(listener =>
      listener({ kind: 'protectedData', available: false }),
    );
  });
  expect(screen.getByTestId('conversation-a2ui-close-modal')).toBeTruthy();
  expect(protectedDataAvailable).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('conversation-a2ui-close-modal'));

  const archive = storeConversationA2UILayout(root, answer);
  const restored = restoreConversationA2UILayout(archive, answer)!;
  await ui.rerender(tree(restored));
  expect(screen.getByText('검증된 내용')).toBeTruthy();
  expect(screen.queryByTestId('conversation-a2ui-open-modal')).toBeNull();
  await ui.unmount();
  expect(nativeListeners.size).toBe(0);
});

it('keeps a touch-close for an exact first short attached conversation detail', async () => {
  const root = select([frame()])!;
  const owner = {
    surface: (node: typeof root) => (node === root ? 'orot:1:2' : undefined),
    subscribe: (_listener: () => void) => () => {},
  };
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    end: () => {},
    isActive: async () => false,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  });
  await render(
    <NavigationGeometryProvider>
      <ConversationA2UILocalDraftOwner.Provider value={owner}>
        <ConversationA2UISurface root={root} />
      </ConversationA2UILocalDraftOwner.Provider>
    </NavigationGeometryProvider>,
  );
  const sensorID = 'navigation-window-geometry-sensor';
  const parent = screen.getByTestId(sensorID, { includeHiddenElements: true });
  const windowBounds = { x: 0, y: 0, width: 880, height: 760 };
  const geometry = {
    windowObservationID: '10caf34c-cfb3-41bb-bb97-b8dcdf53b741',
    windowBounds,
    viewportBounds: windowBounds,
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    navigationSide: 'right',
    navigationWidth: 48,
    navigationFrame: { x: 816, y: 120, width: 48, height: 480 },
    attachedRailReceipt: '262c5a3b-da68-432d-a0e6-819ccaaaccab',
  };
  await fireEvent(parent, 'geometryChange', { nativeEvent: geometry });
  await fireEvent.press(screen.getByTestId('conversation-a2ui-open-modal'));
  const panel = await screen.findByText('검증된 내용');
  const native = mockMeasuredModalBody();
  try {
    let modal = panel.parent;
    while (modal && modal.type !== 'Modal') modal = modal.parent;
    if (!modal) throw Error('Missing stock native Modal');
    expect(modal.props.presentationStyle).toBe('overFullScreen');
    expect(modal.props.allowSwipeDismissal).not.toBe(true);
    const earlyTop = Boolean(
      screen.queryByTestId('conversation-a2ui-close-modal'),
    );
    const sensor = screen
      .getAllByTestId(sensorID, { includeHiddenElements: true })
      .find(node => node !== parent);
    if (!sensor) throw Error('Missing active synthetic modal sensor');
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        ...geometry,
        attachedRailReceipt: '262c5a3b-da68-432d-a0e6-819ccaaaccac',
        navigationFrame: { ...geometry.navigationFrame, height: 48 },
      },
    });
    expect(panel).toBeVisible();
    const close = screen.getByTestId('conversation-a2ui-close-modal');
    expect(close).toBeEnabled();
    expect(native.count()).toBeGreaterThan(0);
    expect(screen.getByTestId('conversation-a2ui-close-escape')).toHaveStyle({
      bottom: 16,
    });
    const { compact, detachedTop } = await observeModalCompactAfterDetach(
      sensor,
      geometry.windowObservationID,
      () => screen.queryByTestId('conversation-a2ui-close-modal'),
    );
    await fireEvent.press(compact);
    expect(screen.queryByText('검증된 내용')).toBeNull();
    expect({ earlyTop, detachedTop }).toEqual({
      earlyTop: false,
      detachedTop: false,
    });
  } finally {
    native.restore();
  }
});
