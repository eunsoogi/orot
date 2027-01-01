import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import '../../../test-support/mocks/conversationExecution';
import { fireEvent, screen } from '@testing-library/react-native';
import {
  photoMessageDeparture,
  photoModels,
  unavailable,
} from '../testSupport/photoMessageDeparture';
import { typed } from '../testSupport/unsentMessageScreen';
import { visitAnotherScreen } from '../testSupport/visitAnotherScreen';

jest.mock('react-native-keychain', () =>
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
});
