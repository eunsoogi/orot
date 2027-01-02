import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { fireEvent, screen } from '@testing-library/react-native';
import {
  photoMessageDeparture,
  photoModels,
  replyNotSaved,
  unavailable,
} from '../testSupport/photoMessageDeparture';
import { pressSend, type, typed } from '../testSupport/unsentMessageScreen';
import { visitAnotherScreen } from '../testSupport/visitAnotherScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

describe.each(photoModels)('%s', model => {
  test.each([true, false])(
    'a single photo waits for return after its native protection check, background time %s',
    async permission => {
      const sent = await photoMessageDeparture({
        model,
        count: 1,
        permission,
        stage: 'final protection',
      });
      try {
        await sent.leave();
        await sent.proceed();
        expect(sent.requests()).toBe(0);
        await sent.comeBack();
        await sent.settle();
        expect(sent.shown()).toMatchObject({ questions: 1, answers: 1 });
        expect(sent.requests()).toBe(1);
        expect(await sent.savedRows()).toHaveLength(1);
      } finally {
        sent.close();
      }
    },
  );

  test.each(['consent check', 'transfer'] as const)(
    'the remounted composer can stop a request at %s without background time',
    async stage => {
      const sent = await photoMessageDeparture({
        model,
        count: 1,
        stage,
        permission: false,
      });
      try {
        await visitAnotherScreen(sent, 'closed');
        await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
        await sent.proceed();
        expect(sent.shown()).toMatchObject({ sending: 0, answers: 0 });
        expect(sent.requests()).toBe(stage === 'transfer' ? 1 : 0);
        expect(await sent.savedRows()).toEqual([]);
      } finally {
        sent.close();
      }
    },
  );

  test.each([true, false])(
    'a failure returns the photo and reason to the remounted composer, background time %s',
    async permission => {
      const sent = await photoMessageDeparture({
        model,
        count: 2,
        stage: 'transfer',
        permission,
      });
      try {
        await visitAnotherScreen(sent, 'closed');
        await sent.proceed('failure');
        expect(sent.shown()).toMatchObject({
          text: typed,
          photos: sent.images,
          notices: [unavailable],
        });
        expect(sent.requests()).toBe(1);
        expect(await sent.savedRows()).toEqual([]);
      } finally {
        sent.close();
      }
    },
  );

  test.each([
    ['edited', '다음 질문만 남겨 둡니다'],
    ['cleared', ''],
  ] as const)(
    'an away failure keeps the %s composer draft out of the next send',
    async (_kind, nextDraft) => {
      const sent = await photoMessageDeparture({
        model,
        count: 1,
        stage: 'transfer',
        permission: true,
      });
      try {
        await type('다음 질문만 남겨 둡니다');
        if (!nextDraft) await type('');
        await sent.phase('inactive');
        await sent.proceed('failure');
        await sent.comeBack();
        expect(sent.shown()).toMatchObject({
          text: nextDraft,
          photos: sent.images,
          notices: [unavailable],
        });
        expect(sent.requests()).toBe(1);
        expect(await sent.savedRows()).toEqual([]);
        await pressSend();
        await sent.settle();
        const rows = await sent.savedRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]!.authored_caption).toBe(nextDraft || null);
        expect(sent.requests()).toBe(2);
      } finally {
        sent.close();
      }
    },
  );

  test.each([
    { count: 1, caption: typed },
    { count: 2, caption: '' },
  ])(
    'an unleased transfer keeps $count thumbnail(s) and sending status after route return (caption length=$caption.length)',
    async ({ count, caption }) => {
      const sent = await photoMessageDeparture({
        model,
        count,
        caption,
        stage: 'transfer',
        permission: false,
      });
      try {
        await visitAnotherScreen(sent, 'closed');
        expect(sent.shown()).toMatchObject({
          sending: 1,
          questions: caption ? 1 : 0,
        });
        expect(sent.sentPhotos()).toBe(count);
        await sent.proceed();
        await sent.settle();
        expect(sent.shown()).toMatchObject({ sending: 0, answers: 1 });
        expect(sent.requests()).toBe(1);
        expect(await sent.savedRows()).toHaveLength(1);
      } finally {
        sent.close();
      }
    },
  );

  test.each([
    ['edited', '직접 수정한 질문'],
    ['cleared', ''],
  ] as const)(
    'an in-place SQLite write rejection keeps the notice across restore until %s',
    async (_kind, nextDraft) => {
      const sent = await photoMessageDeparture({
        model,
        count: 1,
        stage: 'saving',
        permission: true,
      });
      try {
        await sent.proceed('write-failure');
        expect(sent.shown()).toMatchObject({
          text: typed,
          photos: [],
          notices: [replyNotSaved],
          answers: 0,
          sending: 0,
        });
        expect(sent.requests()).toBe(1);
        expect(await sent.savedRows()).toEqual([]);
        expect(screen.getAllByText(replyNotSaved)).toHaveLength(1);
        await type(nextDraft);
        expect(sent.shown()).toMatchObject({ text: nextDraft, notices: [] });
        expect(screen.queryByText(replyNotSaved)).toBeNull();
      } finally {
        sent.close();
      }
    },
  );

  test.each([
    ['history-before', true],
    ['history-after', true],
    ['background', true],
    ['background', false],
  ] as const)(
    'SQLite write rejection during %s (background time %s) keeps the notice without re-attaching photos',
    async (route, permission) => {
      const sent = await photoMessageDeparture({
        model,
        count: 1,
        stage: 'saving',
        permission,
      });
      try {
        if (route === 'history-before') {
          await visitAnotherScreen(sent, 'closed', () =>
            sent.proceed('write-failure'),
          );
        } else if (route === 'history-after') {
          await visitAnotherScreen(sent, 'closed');
          await sent.proceed('write-failure');
        } else {
          await sent.leave();
          await sent.proceed('write-failure');
          await sent.comeBack();
        }
        expect(sent.shown()).toMatchObject({
          text: typed,
          photos: [],
          notices: [replyNotSaved],
          answers: 0,
          sending: 0,
        });
        expect(sent.requests()).toBe(1);
        expect(await sent.savedRows()).toEqual([]);
      } finally {
        sent.close();
      }
    },
  );
});
