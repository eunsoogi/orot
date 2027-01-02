import { t } from '../../i18n';
import { createDirectPhotoSendAction } from '../directPhotoSendAction';
import { carryUnsentText, returnStoppedPhoto } from '../unsentComposer';
import type {
  ConversationSession,
  ConversationSessions,
  ConversationSnapshot,
} from '../conversationSessionTypes';

const reason = 'Synthetic accepted photo failure';
const session = (
  id: number,
  change: Partial<ConversationSession> = {},
): ConversationSession => ({
  id,
  title: '',
  createdAt: '2027-01-01T00:00:00Z',
  draft: '',
  messages: [],
  pendingMessage: null,
  busy: false,
  error: '',
  ...change,
});
const move = (from: ConversationSnapshot, activeId: number, photos: boolean) =>
  carryUnsentText(
    { continuousSession: jest.fn() },
    from,
    { ...from, activeId },
    undefined,
    { photos },
  );

// Photo bytes follow the one shared composer; a terminal error does not.
test.each([
  ['acceptedPhotoFailure', true],
  ['acceptedPhotoFailure', false],
  ['acceptedPhotoBubble', true],
  ['acceptedPhotoBubble', false],
  ['acceptedPhotoNotice', true],
  ['acceptedPhotoNotice', false],
] as const)(
  'keeps %s at its owner (attached photo: %s)',
  (errorSurface, photos) => {
    const from = {
      activeId: 1,
      sessions: [
        session(1, { error: reason, errorSurface, draft: 'Returned' }),
        session(2, { draft: 'Earlier' }),
      ],
    };
    const away = move(from, 2, photos);
    expect(away.sessions[0]).toMatchObject({
      error: reason,
      errorSurface,
      draft: '',
    });
    expect(away.sessions[1]).toMatchObject({
      error: '',
      draft: 'Earlier\nReturned',
    });
    const back = move(away, 1, photos);
    expect(back.sessions[0]).toMatchObject({
      error: reason,
      errorSurface,
      draft: 'Earlier\nReturned',
    });
    expect(back.sessions[1]).toMatchObject({ error: '', draft: '' });
  },
);

test('fresh photo without text cannot carry a terminal photo notice', () => {
  const from = {
    activeId: 1,
    sessions: [
      session(1, { error: reason, errorSurface: 'acceptedPhotoFailure' }),
      session(2, { draft: 'Earlier' }),
    ],
  };
  expect(move(from, 2, true).sessions).toBe(from.sessions);
});

test('the genuinely unsent preflight notice still follows the shared composer', () => {
  const from = {
    activeId: 1,
    sessions: [
      session(1, { error: reason, errorSurface: 'composerPreflight' }),
      session(2),
    ],
  };
  const away = move(from, 2, true);
  expect(away.sessions[0]?.error).toBe('');
  expect(away.sessions[1]).toMatchObject({
    error: reason,
    errorSurface: 'composerPreflight',
  });
});

test.each([
  [true, reason, true, 1, 'acceptedPhotoFailure'],
  [false, reason, true, 2, 'composerPreflight'],
  [true, undefined, true, 2, 'composerPreflight'],
  [false, undefined, true, 2, 'composerPreflight'],
  [true, undefined, false, 1, 'acceptedPhotoFailure'],
  [true, reason, false, 1, 'acceptedPhotoFailure'],
] as const)(
  'return settles at the correct owner (started: %s, reason: %s, returns photo: %s)',
  (started, notice, keepsPhotos, owner, surface) => {
    const outgoing = {
      id: 10,
      role: 'user',
      content: 'Caption',
      photoAttached: true,
      deliveryPending: true,
    } as const;
    const from = session(1, {
      directPhotoActivityId: started ? outgoing.id : undefined,
      currentDisplayMessages: [outgoing],
    });
    const target = session(2, { draft: 'Earlier' });
    const snapshot = { activeId: 2, sessions: [from, target] };
    const refuseSend = jest.fn();
    const restoreDraft = jest.fn();
    const restore = jest.fn();
    const store = {
      continuous: true,
      getSnapshot: () => snapshot,
      refuseSend,
      restoreDraft,
      directPhotoDrafts: { restore },
    } as unknown as ConversationSessions;
    expect(
      returnStoppedPhoto(
        store,
        1,
        ['synthetic-photo'],
        true,
        notice,
        true,
        keepsPhotos,
      ),
    ).toBe(true);
    expect(restoreDraft).toHaveBeenCalledWith(2, 'Earlier\nCaption');
    if (keepsPhotos)
      expect(restore).toHaveBeenCalledWith(2, ['synthetic-photo']);
    else expect(restore).not.toHaveBeenCalled();
    expect(refuseSend).toHaveBeenCalledWith(
      owner,
      notice ??
        (started ? t('ragConversation.photo.imageInterrupted') : undefined),
      surface,
    );
  },
);

test.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
] as const)(
  'a refused in-flight write keeps only valid returned input (answered: %s, explicit withdrawal: %s)',
  async (answered, withdrawal) => {
    const giveBack = jest.fn().mockReturnValue(true);
    const action = createDirectPhotoSendAction({
      owns: () => true,
      giveBack,
      showInterruption: jest.fn(),
    });
    action.sent();
    if (answered) action.answer();
    let rejectWrite!: (stored: boolean) => void;
    const result = action.save(
      () =>
        new Promise(resolve => {
          rejectWrite = resolve;
        }),
    );
    if (withdrawal) action.withdraw();
    else action.controller.abort();
    expect(giveBack).not.toHaveBeenCalled();
    rejectWrite(false);
    expect(await result).toBe(false);
    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(giveBack).toHaveBeenCalledWith(
      withdrawal,
      undefined,
      true,
      withdrawal || !answered,
    );
  },
);

test('explicit authority withdrawal never returns an already durable reply', async () => {
  const giveBack = jest.fn().mockReturnValue(true);
  const action = createDirectPhotoSendAction({
    owns: () => true,
    giveBack,
    showInterruption: jest.fn(),
  });
  action.sent();
  action.answer();
  let finishWrite!: (stored: boolean) => void;
  const result = action.save(
    () =>
      new Promise(resolve => {
        finishWrite = resolve;
      }),
  );
  action.withdraw();
  finishWrite(true);
  expect(await result).toBe(true);
  expect(giveBack).not.toHaveBeenCalled();
});

test('even a late ordinary failure cannot re-attach an already answered photo', () => {
  const giveBack = jest.fn().mockReturnValue(true);
  const action = createDirectPhotoSendAction({
    owns: () => true,
    giveBack,
    showInterruption: jest.fn(),
  });
  action.sent();
  action.answer();
  expect(action.fail(reason)).toBe(true);
  expect(giveBack).toHaveBeenCalledWith(true, reason, true, false);
});
