import { act, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { conversationJoinedHistoryOption } from '../../aiFeatures/integration/conversationJoinedHistoryOption';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { photoTransport } from './earlierConversationFixture';
import { mockDirectPhotoAppState } from './mockDirectPhotoAppState';
import {
  input,
  notSent,
  photoReply,
  pressSend,
  type,
  typed,
  unsentMessageScreen,
} from './unsentMessageScreen';

/** Every kind of model that accepts a photo in a conversation. */
export const photoModels = ['chatgpt', 'anthropic-api', 'gemini-api'] as const;
/** Where the Send waits when the person leaves. */
export type PhotoSendStage =
  | 'consent check'
  | 'permission request'
  | 'final protection'
  | 'transfer'
  | 'answer check'
  | 'saving'
  | 'saved but not shown';

export const interrupted = t('ragConversation.photo.imageInterrupted');
export const unavailable = t('ragConversation.photo.imageUnavailable');
export const replyNotSaved = t('ragConversation.photo.imageReplyNotSaved');

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 40; turn++)
      await new Promise<void>(resolve => setImmediate(resolve));
  });

/** One photo message on the Conversation screen that waits at `stage` of its
 * first Send, on a synthetic phone that the person leaves, locks and opens. */
export async function photoMessageDeparture({
  model,
  count,
  stage,
  permission = true,
  caption = typed,
}: {
  readonly model: (typeof photoModels)[number];
  readonly count: number;
  readonly stage: PhotoSendStage;
  /** Whether iOS gives the transfer background time. */
  readonly permission?: boolean;
  readonly caption?: string;
}) {
  const phone = mockDirectPhotoAppState();
  const native = conversationExecutionNative()!;
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  const leases = new Set<string>();
  let readable = true,
    locked = false,
    requests = 0,
    opening = false,
    preflightChecks = 0,
    writesWhileLocked = 0,
    held = false,
    rejectWrite = false;
  const wire: NonNullable<Parameters<typeof photoTransport>[1]> = {};
  let release = () => {};
  /** Holds only the first Send, and only at the stage under test. */
  const holdAt = async (at: PhotoSendStage) => {
    if (at !== stage || held) return;
    held = true;
    await new Promise<void>(resolve => (release = resolve));
  };
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...native,
    protectedDataAvailable: async () => {
      if (opening && !requests && ++preflightChecks === (permission ? 2 : 1))
        await holdAt('final protection');
      if (requests) await holdAt('answer check');
      return readable;
    },
    async begin(id) {
      opening = true;
      if (permission) leases.add(id);
      await holdAt('permission request');
      return permission;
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
  const f = await unsentMessageScreen(undefined, storage => ({
    // The current conversation continues into the earlier ones, as in the app.
    readJoinedHistory: conversationJoinedHistoryOption(async () => storage),
    writeDirectPhotoReply: async (...args) => {
      await holdAt('saving');
      if (locked) writesWhileLocked++;
      if (rejectWrite) throw new Error('Synthetic storage rejection');
      await storage.writeDirectPhotoReply(...args);
      await holdAt('saved but not shown');
    },
  }));
  const live = {
    current: () => true,
    subscribe: () => () => {},
    retainAuthoredCaption: true as const,
  };
  if (model === 'chatgpt') {
    const start = photoTransport(true, wire);
    const respond = start.getMockImplementation()!;
    start.mockImplementation(async (...args) => {
      requests++;
      // The native call returns at once; its reply arrives as an event.
      holdAt('transfer').then(() => respond(...args));
    });
  } else {
    const reply = {
      status: 200,
      json:
        model === 'anthropic-api'
          ? {
              id: 'synthetic',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: photoReply }],
              stop_reason: 'end_turn',
            }
          : {
              candidates: [
                {
                  content: { parts: [{ text: photoReply }] },
                  finishReason: 'STOP',
                },
              ],
            },
    };
    const { selected } = photoSelection(model, reply, true, {
      transport: () => async () => {
        requests++;
        await holdAt('transfer');
        if (wire.failure) throw new Error('Synthetic network loss');
        return reply;
      },
    });
    jest
      .mocked(ports.authorization)
      .mockResolvedValue({ selected, ...live } as never);
    jest.mocked(ports.grant).mockResolvedValue(live);
  }
  jest.mocked(ports.grant).mockImplementation(async () => {
    await holdAt('consent check');
    return live;
  });
  // The same small picture with another density value is another photo.
  const images = [
    syntheticDirectJPEG,
    syntheticDirectJPEG.replace('AQAB', 'AgAC'),
  ].slice(0, count);
  await act(async () =>
    f.store.directPhotoDrafts.replace(f.activeId(), images),
  );
  if (caption) await type(caption);
  await pressSend();
  await waitFor(() => expect(held).toBe(true));
  await settle();

  const phase = async (next: 'active' | 'inactive' | 'background') => {
    await act(async () => phone.phase(next));
    await settle();
  };
  const savedRows = async () =>
    (await f.stored(f.current)).conversation_direct_photo_replies!;
  const shown = () => ({
    sending: screen.queryAllByText(/전송 중/u).length,
    answers: screen.queryAllByText(photoReply).length,
    questions: caption ? screen.queryAllByText(caption).length : 0,
    text: input().props.value as string,
    photos: f.store.directPhotoDrafts.read(f.activeId()) ?? [],
    notices: [interrupted, notSent, unavailable, replyNotSaved].filter(notice =>
      screen.queryByText(notice),
    ),
  });
  return {
    f,
    images,
    settle,
    phase,
    shown,
    sentPhotos: () =>
      screen.queryAllByTestId('conversation-sent-photo-image').length,
    savedRows,
    requests: () => requests,
    writesWhileLocked: () => writesWhileLocked,
    async leave() {
      await phase('inactive');
      await phase('background');
    },
    /** `silent`: iOS only answers that the data is closed, without an event. */
    async lock(silent = false) {
      locked = true;
      readable = false;
      if (!silent) await act(async () => phone.loseProtection());
      await settle();
    },
    /** The background time ends, now or while the app was suspended. */
    async endPermission(silent = false) {
      const ended = [...leases];
      leases.clear();
      if (!silent)
        await act(async () => {
          for (const requestId of ended)
            for (const listener of [...listeners])
              listener({ kind: 'expired', requestId });
        });
      await settle();
    },
    async comeBack() {
      if (locked) {
        locked = false;
        readable = true;
        await act(async () => phone.regainProtection());
      }
      await phase('active');
    },
    /** What the first Send waited for happens. */
    async proceed(result: 'answer' | 'failure' | 'write-failure' = 'answer') {
      if (result === 'failure') wire.failure = { kind: 'interrupted' };
      rejectWrite = result === 'write-failure';
      await act(async () => release());
      await settle();
      delete wire.failure;
    },
    close() {
      f.close();
      phone.restore();
    },
  };
}
