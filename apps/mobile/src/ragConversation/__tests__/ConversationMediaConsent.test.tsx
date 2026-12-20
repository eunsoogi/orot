import '../testSupport/mockSelectedFileAuthorization';
import '../testSupport/mockConversationFilePicker';
import { fireEvent, render } from '@testing-library/react-native';
import {
  withFileToolTurns,
  withPhotoToolTurns,
} from '../../aiFeatures/integration/testSupport/mediaToolPorts';
import {
  mediaToolTurnFixture,
  scriptedMediaTurn,
  earlierRecordId,
} from '../../aiFeatures/integration/testSupport/mediaToolTurnFixture';
import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationPhotoImageSend } from '../../aiFeatures/integration/sendConversationPhotoImage';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import { consumeVerifiedConversationFile } from '../conversationFileNativeModule';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';
import {
  createConversationSessions,
  type ConversationSession,
} from '../conversationSessions';
import { ConversationMessage } from '../ConversationMessage';

afterEach(() => jest.restoreAllMocks());

const prompt = 'Compare with the earlier record.';
const modes = ['valid', 'second read', 'continuation', 'before save'] as const;
function scenario(mode: (typeof modes)[number]) {
  let live = true;
  let reads = 0;
  const f = mediaToolTurnFixture(request => {
    if (
      request.allowedScope.sourceKinds.includes('personal_record') &&
      ++reads === 2 &&
      mode === 'second read'
    )
      live = false;
    return live ? 'authorized' : 'renewal_required';
  });
  const current = jest.fn(() => live);
  Object.assign(f.consent, { isAuthorizationCurrent: current });
  const turn = scriptedMediaTurn(
    (mode === 'second read' ? ['a', 'b'] : ['a']).map(id => ({
      id,
      name: 'local-personal-records',
      arguments: { query: 'synthetic note' },
    })),
    undefined,
    undefined,
    () => {
      if (mode === 'continuation') live = false;
    },
  );
  return {
    turn,
    f,
    revoke: () => {
      live = false;
    },
    check: async (messages: ConversationSession['messages']) => {
      expect(turn.continuations).toHaveLength(mode === 'second read' ? 0 : 1);
      expect(current).toHaveBeenCalled();
      const answer = messages.find(m => m.role === 'assistant');
      if (mode !== 'valid') {
        for (const message of messages.filter(m => m.role === 'assistant')) {
          expect(message.content).toBe('');
          expect(message.citations).toBeUndefined();
          expect(message.incomplete).toBe(true);
        }
        return;
      }
      expect(answer?.citations).toHaveLength(1);
      const open = jest.fn();
      const view = await render(
        <ConversationMessage
          message={answer!}
          onOpenSource={open}
          onLinkError={jest.fn()}
        />,
      );
      const source = view.getByTestId(
        /^rag-conversation-message-\d+-citation-/,
      );
      expect(source).toBeEnabled();
      await fireEvent.press(source);
      expect(open).toHaveBeenCalledWith(answer!.citations![0]);
      expect(
        JSON.stringify(f.source.registry.resolve(open.mock.calls[0]![0])),
      ).toContain(earlierRecordId);
    },
  };
}

test.each(modes)(
  'photo reply and source with record consent %s',
  async mode => {
    const { f, turn, check, revoke } = scenario(mode);
    withPhotoToolTurns(turn);
    const write = jest.fn(async () => {});
    const store = createConversationSessions({
      retention: {
        invalidate: jest.fn(),
        activeLease: () => ({ id: 'synthetic', version: 1 }),
      } as never,
      restoreSessionPage: jest.fn(),
      readSavedHistoryDisplay: jest.fn(),
      writeDirectPhotoReply: write,
    });
    const id = store.getSnapshot().activeId;
    store.setDraft(id, prompt);
    const session = () =>
      store.getSnapshot().sessions.find(item => item.id === id)!;
    const retain = store.retainDirectPhoto(id)!;
    expect(retain.start(prompt, session().draftEditRevision)).toBe(true);
    expect(retain.activate()).toBe(true);
    const photo = setupPhotoSend();
    const result = await createConversationPhotoImageSend({
      ...photo.input,
      prompt,
      tools: (signal, toolTurns) =>
        f.tools({ selected: f.selected, signal, toolTurns }),
    })();
    if (mode === 'before save') {
      expect(result.status).toBe('answer');
      revoke();
    }
    if (result.status === 'answer') await retain.commit(result, () => true);
    else expect(result.status).toBe('cancelled');
    expect(write).toHaveBeenCalledTimes(mode === 'valid' ? 1 : 0);
    await check(session().currentDisplayMessages ?? []);
    store.dispose();
  },
);

test.each(modes)(
  'file composer reply and source with record consent %s',
  async mode => {
    const { f, turn, check, revoke } = scenario(mode);
    withFileToolTurns(turn);
    const witness = { current: () => true, subscribe: () => () => {} };
    jest
      .mocked(ports.authorization)
      .mockResolvedValue({ ...witness, selected: syntheticFileSelection() });
    jest.mocked(ports.grant).mockResolvedValue(witness);
    jest.mocked(ports.confirm).mockResolvedValue(true);
    jest.mocked(consumeVerifiedConversationFile).mockResolvedValueOnce({
      mediaType: 'text/plain',
      base64: 'SGVsbG8gd29ybGQ=',
      byteCount: 11,
      utf8Text: 'Hello world',
    });
    const { store, view, id } = await renderStagedFileComposer(prompt, {
      mediaTools: f.tools,
    });
    const beforeSave = jest.fn(revoke);
    if (mode === 'before save') {
      const send = store.send.bind(store);
      jest.spyOn(store, 'send').mockImplementation((key, sender) =>
        send(key, async (...args) => {
          const outcome = await sender(...args);
          expect(outcome.status).toBe('answer');
          beforeSave();
          return outcome;
        }),
      );
    }
    await fireEvent.press(view.getByTestId('rag-conversation-send'));
    if (mode === 'before save') expect(beforeSave).toHaveBeenCalled();
    await check(
      store.getSnapshot().sessions.find(item => item.id === id)!.messages,
    );
    store.dispose();
  },
);
