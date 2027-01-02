import '../testSupport/mockLocalConversationFileAttachment';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import {
  notifyLocalDataCleared,
  subscribeLocalDataClear,
} from '../../storage/localDataClearEvents';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import * as dispatch from '../dispatchConversationFileSend';
import {
  syntheticFileGrant,
  syntheticFileRead,
} from '../testSupport/approveSyntheticFile';
import { renderOwnedFileComposer } from '../testSupport/ownedFileComposer';

// Synthetic draft only: surrounding and inner whitespace, tabs, line breaks.
const RAW = ' \t\n합성  질문\n 중간\t3916\n ';
const Q = RAW.trim();
const ordinarySend = jest.fn();
const spy = jest.spyOn(dispatch, 'dispatchConversationFileSend');

const flush = () => act(async () => {});
const input = () => screen.getByTestId('rag-conversation-input');
async function type(value: string) {
  expect(input().props.editable).toBe(true);
  await fireEvent.changeText(input(), value);
  await flush();
  expect(input().props.value).toBe(value);
}
const removeFile = () =>
  fireEvent.press(screen.getByRole('button', { name: '첨부 파일 제거' }));
const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));

type Mode = (typeof MODES)[number];
const MODES = [
  'readStop',
  'readEdit',
  'readSpaces',
  'readOther',
  'readNewTurn',
  'readSwitch',
  'readClear',
  'readUnmount',
  'readDispose',
  'lateResponse',
  'lateEdit',
  'busyEdit',
  'busyOther',
  'busySpaces',
  'readRetry',
  'readRetryCancel',
  'readEraseStop',
  'readEraseRemove',
  'readEraseFailure',
  'lateEraseFailure',
  'readEraseSuccess',
  'readEraseAfterStop',
  'readEraseRetype',
] as const;
const EDITS: Partial<Record<Mode, string>> = {
  readEdit: Q,
  readSpaces: `${Q} `,
  readOther: '새 질문',
  lateEdit: Q,
  busyEdit: `${Q}  `,
  busyOther: '다른 질문',
  busySpaces: '  \t',
  readEraseAfterStop: '',
};

test.each(MODES)(
  '%s never lets a late turn overwrite the draft',
  async mode => {
    jest.clearAllMocks();
    const late = mode.startsWith('late');
    jest
      .mocked(bindLocalProtectedDataGeneration)
      .mockReturnValue(async current => current?.() ?? true);
    const answered = {
      status: 'answer',
      answer: 'Synthetic file reply.',
      citations: [],
    } as const;
    ordinarySend.mockReset().mockResolvedValue(answered);
    jest.mocked(ports.authorization).mockResolvedValue({
      selected: syntheticFileSelection(),
      current: () => true,
      subscribe: () => () => {},
    });
    jest.mocked(ports.grant).mockResolvedValue(syntheticFileGrant);
    let release = () => {};
    const gate = new Promise<void>(resolve => (release = resolve));
    if (late) {
      ordinarySend.mockImplementationOnce(async (...[, , , turn]) => {
        turn?.beforeModelRequest?.();
        await gate;
        if (mode === 'lateEraseFailure')
          throw Error('Synthetic response failure');
        return answered;
      });
    }
    jest
      .mocked(fileNative.consumeVerifiedConversationFile)
      .mockImplementation(async () => {
        if (!late) await gate;
        if (mode === 'readEraseFailure') throw Error('Synthetic read failure');
        return syntheticFileRead;
      });
    const { store, id, view, draftOf } = await renderOwnedFileComposer(
      RAW,
      ordinarySend,
    );
    let expected: string | undefined = RAW;
    let other: number | undefined;
    let mounted = true;
    try {
      await press('rag-conversation-send');
      await flush();
      expect(input().props.value).toBe('');
      expect(draftOf()).toBe('');
      expect(fileNative.consumeVerifiedConversationFile).toHaveBeenCalledTimes(
        1,
      );
      if (mode === 'readClear') {
        const stop = subscribeLocalDataClear(() => store.invalidateAll());
        await act(async () => notifyLocalDataCleared());
        stop();
        expect(draftOf()).toBeUndefined();
        expected = undefined;
      } else if (mode === 'readSwitch') {
        await act(async () => {
          store.create();
          other = store.getSnapshot().activeId;
          store.setDraft(other, Q);
        });
      } else if (mode === 'readUnmount' || mode === 'readDispose') {
        await view.unmount();
        mounted = false;
        // The Send goes on behind another screen and is answered there.
        expected = '';
        if (mode === 'readDispose') {
          store.dispose();
          expected = draftOf();
        }
      } else if (mode.startsWith('busy')) {
        expected = EDITS[mode]!;
        await type(expected);
        await removeFile();
      } else if (mode.includes('Erase') && mode !== 'readEraseAfterStop') {
        // Both states look empty, but only the first clear belongs to send.
        expect(ordinarySend).toHaveBeenCalledTimes(late ? 1 : 0);
        await type('방금 쓴 새 글');
        expect(draftOf()).toBe('방금 쓴 새 글');
        await type('');
        expect(draftOf()).toBe('');
        expected = '';
        if (mode === 'readEraseStop') {
          await press('rag-conversation-cancel');
          await flush();
          expect([input().props.value, draftOf()]).toEqual(['', '']);
        }
        if (mode === 'readEraseRetype') {
          expected = '  새로 쓴 글 ';
          await type(expected);
        }
        if (mode === 'readEraseRemove' || mode === 'readEraseRetype')
          await removeFile();
      } else {
        await press('rag-conversation-cancel');
        await flush();
        // The stopped turn hands back the exact text at once.
        expect(draftOf()).toBe(RAW);
        if (EDITS[mode] !== undefined) {
          expected = EDITS[mode]!;
          await type('수정 중');
          await type(expected);
        }
        if (mode === 'readNewTurn') {
          await type('새 턴');
          await act(async () => {
            await store.send(id, async () => ({
              status: 'answer',
              answer: '합성',
              citations: [],
            }));
          });
          expected = '';
        }
        if (mode.startsWith('readRetry')) {
          let finish: (value: { status: 'unavailable' }) => void = () => {};
          ordinarySend.mockImplementationOnce(
            () => new Promise(resolve => (finish = resolve)),
          );
          await type(Q);
          await press('rag-conversation-send');
          await flush();
          expect(ordinarySend).toHaveBeenCalledTimes(1);
          expect(draftOf()).toBe('');
          if (mode === 'readRetryCancel')
            await press('rag-conversation-cancel');
          await act(async () => finish({ status: 'unavailable' }));
          expected = Q;
          expect(draftOf()).toBe(Q);
        }
      }
      // Let the first turn's read or response finish late.
      await act(async () => {
        release();
        await spy.mock.results[0].value;
      });
      const success = mode === 'readEraseSuccess';
      const plainRetry = mode.startsWith('readRetry');
      expect(ordinarySend).toHaveBeenCalledTimes(
        late || success || plainRetry || mode === 'readUnmount' ? 1 : 0,
      );
      if (mode.includes('Erase')) {
        const result = await spy.mock.results[0].value;
        // A downstream response failure follows a successful verified read.
        if (mode === 'lateEraseFailure')
          expect(result).toEqual({ status: 'failure', kind: 'unavailable' });
        else if (mode === 'readEraseFailure')
          expect(result).toEqual({ status: 'unavailable' });
        else expect(result.status).toBe(success ? 'answer' : 'cancelled');
      }
      if (other !== undefined) expect(draftOf(other)).toBe(Q);
      if (mode === 'readClear')
        expect(store.getSnapshot().sessions.map(s => s.draft)).toEqual(['']);
      if (mounted && expected !== undefined && other === undefined) {
        await flush();
        expect([input().props.value, draftOf()]).toEqual([expected, expected]);
      }
      expect(draftOf()).toBe(expected);
    } finally {
      release();
      if (mounted) await view.unmount();
      if (mode !== 'readDispose') store.dispose();
    }
  },
);
