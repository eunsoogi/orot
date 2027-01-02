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
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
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
  preview,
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

const jpeg = (tag: string) => syntheticDirectJPEG.replace('AQAB', tag);
const two = [jpeg('AQAB'), jpeg('AgAC')];
const one = [jpeg('AwAD')];
const otherText = '기존 대화에 미리 쓴 별개 글';
const draftText = 'Synthetic typed message';
const warnId = 'rag-conversation-composer-warning';
const bubbleId = 'overview-assistant-reply-bubble';
const settle = () =>
  act(async () => {
    for (let i = 0; i < 30; i++) await new Promise<void>(r => setImmediate(r));
  });
const alerts = () => {
  const el = screen.queryByTestId(warnId);
  if (!el) return [];
  return within(el)
    .queryAllByRole('alert')
    .map(n => n.props.children);
};

async function open(cfg: {
  root?: boolean;
  granted?: boolean;
  supportsPhoto?: boolean;
  hold?: boolean;
}) {
  jest.clearAllMocks();
  const phone = mockDirectPhotoAppState(true);
  const native = conversationExecutionNative()!;
  const subs = new Set<(e: ConversationExecutionEvent) => void>();
  const leases = new Set<string>();
  const f = await earlierConversationFixture();
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...native,
    begin: async id => Boolean(leases.add(id)),
    isActive: async id => leases.has(id),
    subscribe: l => {
      subs.add(l);
      const stop = native.subscribe(l);
      return () => {
        subs.delete(l);
        stop();
      };
    },
  });
  const wire: NonNullable<Parameters<typeof setupPhotoSend>[0]> = {
    supportsPhoto: cfg.supportsPhoto,
    holdNative: cfg.hold,
  };
  const photo = setupPhotoSend(wire);
  const live = { current: () => true, subscribe: () => () => {} };
  const p = jest.mocked(ports);
  p.hasPicker.mockReturnValue(true);
  p.pick.mockResolvedValue(photo.input.jpegBase64);
  p.authorization.mockResolvedValue({
    selected: photo.input.selected,
    ...live,
  });
  p.grant.mockResolvedValue(cfg.granted === false ? null : live);
  const el = (root?: boolean) =>
    f.renderScreen(root ? <Text>Overview</Text> : undefined);
  let view = await render(el(cfg.root));
  return {
    f,
    wire,
    start: photo.startPhotoResponse,
    rerender: (root?: boolean) => view.rerender(el(root)),
    remount: async (root?: boolean) => {
      await view.unmount();
      view = await render(el(root));
      await settle();
    },
    expire: async () => {
      await act(async () => phone.phase('inactive'));
      await settle();
      const ids = [...leases];
      leases.clear();
      await act(async () => {
        for (const id of ids)
          subs.forEach(fn => fn({ kind: 'expired', requestId: id }));
      });
      await act(async () => phone.phase('active'));
      await settle();
    },
    close: async () => {
      await view.unmount();
      f.close();
      phone.restore();
    },
  };
}

async function failAndClear(
  h: Awaited<ReturnType<typeof open>>,
  kind: 'provider' | 'expiry',
) {
  const key = kind === 'expiry' ? 'imageInterrupted' : 'imageUnavailable';
  const reason = t(`ragConversation.photo.${key}`);
  await act(() => h.f.store.directPhotoDrafts.replace(h.f.current, two));
  if (kind === 'provider') h.wire.failure = { kind: 'interrupted' };
  await pressSend();
  await waitFor(() => expect(h.start).toHaveBeenCalledTimes(1));
  await (kind === 'expiry' ? h.expire() : settle());
  expect(h.f.store.directPhotoDrafts.read(h.f.current)).toEqual(two);
  expect(alerts()).toEqual([reason]);
  await act(() => h.f.store.directPhotoDrafts.clear(h.f.current));
  expect(h.f.store.directPhotoDrafts.read(h.f.current)).toBeUndefined();
  expect(alerts()).toEqual([reason]);
  return reason;
}

let h: Awaited<ReturnType<typeof open>> | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

test.each(['provider', 'expiry'] as const)(
  'clearing returned photos after %s stays off an unrelated draft',
  async kind => {
    h = await open({ root: true, hold: kind === 'expiry' });
    await act(() => h!.f.store.setDraft(h!.f.earlier, otherText));
    const reason = await failAndClear(h, kind);
    await act(async () => h!.f.store.select(h!.f.earlier));
    expect(h.f.activeId()).toBe(h.f.earlier);
    expect(input().props.value).toBe(otherText);
    expect(h.f.session().error).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(h.f.session(h.f.current)).toMatchObject({
      error: reason,
      errorSurface: 'acceptedPhotoFailure',
    });
  },
);

test.each(['provider', 'expiry'] as const)(
  'replacing cleared photos after %s keeps the warning until retry',
  async kind => {
    h = await open({ root: true, hold: kind === 'expiry' });
    const reason = await failAndClear(h, kind);
    await act(() => h!.f.store.directPhotoDrafts.replace(h!.f.current, one));
    await h.remount(true);
    expect(h.f.store.directPhotoDrafts.read(h.f.current)).toEqual(one);
    expect(alerts()).toEqual([reason]);
    h.wire.failure = undefined;
    h.wire.holdNative = false;
    await pressSend();
    await waitFor(() => expect(h!.start).toHaveBeenCalledTimes(2));
    await settle();
    expect(alerts()).toEqual([]);
    expect(h.f.store.directPhotoDrafts.read(h.f.current)).toBeUndefined();
  },
);

test.each([
  ['ordinary', 'root', false, 'imageSettingsRequired'],
  ['root', 'ordinary', false, 'imageSettingsRequired'],
  ['ordinary', 'root', true, 'imageUnsupported'],
] as const)(
  'preflight refusal survives %s to %s without a bubble (%s)',
  async (first, other, unsupported, key) => {
    h = await open({
      root: first === 'root',
      granted: unsupported,
      supportsPhoto: !unsupported,
    });
    const reason = t(`ragConversation.photo.${key}`);
    await attachPhoto();
    await type(draftText);
    await pressSend();
    await settle();
    const views = [first, other, other, first] as const;
    for (let i = 0; i < views.length; i++) {
      const root = views[i] === 'root';
      if (i === 1) await h.rerender(root);
      if (i > 1) await h.remount(root);
      expect(h.f.session()).toMatchObject({
        error: reason,
        errorSurface: 'composerPreflight',
      });
      expect(input().props.value).toBe(draftText);
      expect(preview()).toBeTruthy();
      expect(alerts()).toEqual([reason]);
      const b = screen.queryByTestId(bubbleId);
      if (root && b) expect(within(b).queryByText(reason)).toBeNull();
    }
    await fireEvent.changeText(input(), 'Edited draft');
    await settle();
    expect(h.f.session().error).toBe('');
    expect(alerts()).toEqual([]);
  },
);
