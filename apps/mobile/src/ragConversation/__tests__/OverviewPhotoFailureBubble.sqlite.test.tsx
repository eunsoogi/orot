import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Text } from 'react-native';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { t } from '../../i18n';
import { useConversationSessions } from '../ConversationSessionsContext';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { earlierConversationFixture } from '../testSupport/earlierConversationFixture';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';
import {
  attachPhoto,
  input,
  pressSend,
  type,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);
jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  ...jest.requireActual(
    '../../assistantAppearance/AssistantAppearanceProvider',
  ),
  useAssistantAppearance: () => ({
    ready: true,
    value: { avatar: 'neutral', name: null },
    canEnter: () => true,
    edit: () => {},
  }),
}));

const unavailable = t('ragConversation.photo.imageUnavailable');
const interrupted = t('ragConversation.photo.imageInterrupted');
const priorAnswer = 'Synthetic current answer';
const caption = 'Synthetic photo caption';
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 30; turn++)
      await new Promise<void>(resolve => setImmediate(resolve));
  });
const readTexts = (id: string, role?: 'alert') => {
  const el = screen.queryByTestId(id);
  const w = el && within(el);
  return (
    w ? (role ? w.queryAllByRole(role) : w.queryAllByText(/./u)) : []
  ).map(n => n.props.children);
};
const bubbleTexts = () => readTexts('overview-assistant-reply-bubble');
const composerWarnings = () =>
  readTexts('rag-conversation-composer-warning', 'alert');
const expectAlerts = (b: string[], c = b) =>
  expect([composerWarnings(), bubbleTexts()]).toEqual([c, b]);
type SceneOpts = { granted?: boolean; failWrite?: boolean };
const denyWrite = () => ({
  writeDirectPhotoReply: () => Promise.reject(new Error('Synthetic')),
});
const m = jest.mocked;
async function overviewPhotoScene(options?: SceneOpts) {
  const phone = mockDirectPhotoAppState(true);
  const native = conversationExecutionNative()!;
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  const leases = new Set<string>();
  m(conversationExecutionNative).mockReturnValue({
    ...native,
    begin: async id => {
      leases.add(id);
      return true;
    },
    isActive: async id => leases.has(id),
    subscribe(listener) {
      listeners.add(listener);
      const stop = native.subscribe(listener);
      return () => {
        listeners.delete(listener);
        stop();
      };
    },
  });
  const wire: NonNullable<Parameters<typeof setupPhotoSend>[0]> = {};
  const override = options?.failWrite ? denyWrite : undefined;
  const f = await earlierConversationFixture(undefined, override);
  m(useConversationSessions).mockReturnValue(f.store);
  const photo = setupPhotoSend(wire);
  m(ports.hasPicker).mockReturnValue(true);
  m(ports.pick).mockResolvedValue(photo.input.jpegBase64);
  const live = { current: () => true, subscribe: () => () => {} };
  const auth = { selected: photo.input.selected, ...live };
  m(ports.authorization).mockResolvedValue(auth);
  m(ports.grant).mockResolvedValue(options?.granted === false ? null : live);
  const start = photo.startPhotoResponse;
  const respond = start.getMockImplementation()!;
  let release = () => {};
  const hold = new Promise<void>(r => {
    release = r;
  });
  start.mockImplementation(async (...args) => {
    await hold;
    return respond(...args);
  });
  const ui = await render(f.renderScreen(<Text>Overview fixture</Text>));
  const phase = async (next: 'active' | 'inactive') => {
    await act(async () => phone.phase(next));
    await settle();
  };
  return {
    f,
    phase,
    photos: () => f.store.directPhotoDrafts.read(f.activeId()),
    async keep(reason: string, draft: string) {
      expectAlerts([reason]);
      expect(screen.queryByText(priorAnswer)).toBeNull();
      await type(draft);
      await settle();
      expectAlerts([reason], []);
      await phase('inactive');
      await phase('active');
      expectAlerts([reason], []);
      await fireEvent.press(screen.getByRole('button', { name: reason }));
      await settle();
      expect(bubbleTexts()).toEqual([]);
      expect(screen.queryByText(priorAnswer)).toBeNull();
    },
    async send(text?: string, held = true) {
      await attachPhoto();
      if (text) await type(text);
      await pressSend();
      if (held) await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      else await settle();
    },
    async expire() {
      const ids = [...leases];
      leases.clear();
      await act(async () =>
        ids.forEach(requestId =>
          listeners.forEach(l => l({ kind: 'expired', requestId })),
        ),
      );
    },
    async fail() {
      wire.failure = { kind: 'interrupted' };
      release();
      await settle();
    },
    release,
    async close() {
      release();
      await ui.unmount();
      f.close();
      phone.restore();
    },
  };
}

async function withScene(
  run: (scene: Awaited<ReturnType<typeof overviewPhotoScene>>) => Promise<void>,
  options?: SceneOpts,
) {
  const scene = await overviewPhotoScene(options);
  try {
    await run(scene);
  } finally {
    await scene.close();
  }
}

test.each([
  ['provider-failure', 'inactive'],
  ['provider-failure', 'off-route'],
  ['expiry', 'inactive'],
] as const)(
  'routes an accepted Overview photo %s during %s to the avatar bubble without resurfacing the earlier answer',
  (outcome, away) =>
    withScene(async scene => {
      expect(bubbleTexts()).toContain(priorAnswer);
      await scene.send(caption);
      if (away === 'off-route') scene.f.setForeground(false);
      await scene.phase('inactive');
      if (outcome === 'expiry') await scene.expire();
      else await scene.fail();
      if (away === 'off-route') scene.f.setForeground(true);
      await scene.phase('active');
      const reason = outcome === 'expiry' ? interrupted : unavailable;
      expect(screen.queryAllByText('닫기')).toHaveLength(0);
      await scene.keep(reason, '다른 초안');
    }),
);

test('clears an accepted photo failure bubble when the next request starts', () =>
  withScene(async scene => {
    await scene.send('First photo caption');
    await scene.phase('inactive');
    await scene.fail();
    await scene.phase('active');
    expect(bubbleTexts()).toEqual([unavailable]);
    await type('Next question');
    const r = {
      status: 'answer' as const,
      answer: 'Next reply',
      citations: [],
    };
    await act(() => scene.f.store.send(scene.f.activeId(), async () => r));
    await settle();
    expect(bubbleTexts()).not.toContain(unavailable);
  }));

test('keeps preflight refusal in the composer and emits no failure bubble on Stop', async () => {
  await withScene(
    async refused => {
      await refused.send(undefined, false);
      const consent = t('ragConversation.photo.imageSettingsRequired');
      expect(composerWarnings()).toEqual([consent]);
      expect(bubbleTexts()).not.toContain(consent);
    },
    { granted: false },
  );
  await withScene(async stopped => {
    await stopped.send();
    await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
    await settle();
    expectAlerts([]);
  });
});

test('keeps write-failure notice across caption restore until the user edits', () =>
  withScene(
    async scene => {
      await scene.send(caption);
      scene.release();
      await settle();
      const reason = t('ragConversation.photo.imageReplyNotSaved');
      expect(input().props.value).toBe(caption);
      expect(scene.photos()).toBeUndefined();
      await scene.keep(reason, '직접 고친 질문');
    },
    { failWrite: true },
  ));
