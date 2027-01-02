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
  pressSend,
  type,
} from '../testSupport/unsentMessageScreen';

jest.mock('react-native-keychain', () =>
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

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 30; turn++)
      await new Promise<void>(resolve => setImmediate(resolve));
  });

async function overviewPhotoScene(options?: { readonly granted?: boolean }) {
  const phone = mockDirectPhotoAppState(true);
  const native = conversationExecutionNative()!;
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  const leases = new Set<string>();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...native,
    async begin(id) {
      leases.add(id);
      return true;
    },
    async isActive(id) {
      return leases.has(id);
    },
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
  const f = await earlierConversationFixture();
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  jest.mocked(ports.hasPicker).mockReturnValue(true);
  const photo = setupPhotoSend(wire);
  jest.mocked(ports.pick).mockResolvedValue(photo.input.jpegBase64);
  const live = { current: () => true, subscribe: () => () => {} };
  jest
    .mocked(ports.authorization)
    .mockResolvedValue({ selected: photo.input.selected, ...live });
  jest
    .mocked(ports.grant)
    .mockResolvedValue(options?.granted === false ? null : live);
  const respond = photo.startPhotoResponse.getMockImplementation()!;
  let release!: () => void;
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  photo.startPhotoResponse.mockImplementation(async (...args) => {
    await hold;
    return respond(...args);
  });
  const ui = await render(f.renderScreen(<Text>Overview fixture</Text>));
  return {
    f,
    phone,
    start: photo.startPhotoResponse,
    expire() {
      const ids = [...leases];
      leases.clear();
      return act(async () => {
        for (const requestId of ids)
          for (const listener of [...listeners])
            listener({ kind: 'expired', requestId });
      });
    },
    fail() {
      wire.failure = { kind: 'interrupted' };
      release();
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

function bubbleTexts() {
  const bubble = screen.queryByTestId('overview-assistant-reply-bubble');
  return bubble
    ? within(bubble)
        .queryAllByText(/./u)
        .map(node => node.props.children)
    : [];
}

function composerWarnings() {
  const warning = screen.queryByTestId('rag-conversation-composer-warning');
  return warning
    ? within(warning)
        .queryAllByRole('alert')
        .map(node => node.props.children)
    : [];
}

test.each([
  ['provider-failure', 'inactive'],
  ['provider-failure', 'off-route'],
  ['expiry', 'inactive'],
] as const)(
  'routes an accepted Overview photo %s during %s to the avatar bubble without resurfacing the earlier answer',
  async (outcome, away) => {
    const scene = await overviewPhotoScene();
    try {
      expect(bubbleTexts()).toContain(priorAnswer);
      await attachPhoto();
      await type('Synthetic photo caption');
      await pressSend();
      await waitFor(() => expect(scene.start).toHaveBeenCalledTimes(1));
      if (away === 'off-route') scene.f.setForeground(false);
      await act(async () => scene.phone.phase('inactive'));
      if (outcome === 'expiry') await scene.expire();
      else {
        scene.fail();
        await settle();
      }
      if (away === 'off-route') scene.f.setForeground(true);
      await act(async () => scene.phone.phase('active'));
      await settle();
      const reason = outcome === 'expiry' ? interrupted : unavailable;
      expect(composerWarnings()).toEqual([reason]);
      expect(bubbleTexts()).toEqual([reason]);
      expect(screen.queryAllByText('닫기')).toHaveLength(0);
      await fireEvent.press(screen.getByRole('button', { name: reason }));
      await settle();
      expect(bubbleTexts()).toEqual([]);
      expect(screen.queryByText(priorAnswer)).toBeNull();
    } finally {
      await scene.close();
    }
  },
);

test('clears an accepted photo failure bubble when the next request starts', async () => {
  const scene = await overviewPhotoScene();
  try {
    await attachPhoto();
    await type('First photo caption');
    await pressSend();
    await waitFor(() => expect(scene.start).toHaveBeenCalledTimes(1));
    await act(async () => scene.phone.phase('inactive'));
    scene.fail();
    await settle();
    await act(async () => scene.phone.phase('active'));
    await settle();
    expect(bubbleTexts()).toEqual([unavailable]);
    await type('Next question');
    await act(async () => {
      await scene.f.store.send(scene.f.activeId(), async () => ({
        status: 'answer',
        answer: 'Next reply',
        citations: [],
      }));
    });
    await settle();
    expect(bubbleTexts()).not.toContain(unavailable);
  } finally {
    await scene.close();
  }
});

test('keeps preflight refusal in the composer and emits no failure bubble on Stop', async () => {
  const refused = await overviewPhotoScene({ granted: false });
  try {
    await attachPhoto();
    await pressSend();
    await settle();
    const consent = t('ragConversation.photo.imageSettingsRequired');
    expect(composerWarnings()).toEqual([consent]);
    expect(bubbleTexts()).not.toContain(consent);
  } finally {
    await refused.close();
  }

  const stopped = await overviewPhotoScene();
  try {
    await attachPhoto();
    await pressSend();
    await waitFor(() => expect(stopped.start).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
    await settle();
    expect(bubbleTexts()).toEqual([]);
    expect(composerWarnings()).toEqual([]);
  } finally {
    await stopped.close();
  }
});
