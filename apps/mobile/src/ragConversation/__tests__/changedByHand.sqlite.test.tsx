import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  createAppointmentRepository,
  createRecordRepository,
  readMeal,
} from '@orot/storage';
import { act, renderHook } from '@testing-library/react-native';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { withAppointmentChangeEvents } from '../../appointments/appointmentChangeEvents';
import { createDietRepository } from '../../diet/dietRepository';
import { useDietSession } from '../../diet/dietSession';
import { fakeNative } from '../../diet/testSupport/dietTestSupport';
import { useMealDetail } from '../../diet/useMealDetail';
import { openLocalManualHistoryRepository } from '../../manualHistory/localRepository';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  change,
  conversationChangeFixture,
} from '../../storage/testSupport/conversationChangeFixture';
import {
  addAppointment,
  addMeal,
  localTime,
} from '../../storage/testSupport/conversationRecords';
import { settle } from '../testSupport/leaveWhileRemembering';
import { shownChangeLines } from '../testSupport/shownChangeLines';
import { tellInApp } from '../testSupport/tellInApp';

jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalAgentMemoryDatabase',
    'openLocalStorage',
    'isCurrentLocalAgentMemoryDatabase',
    'isCurrentLocalRecordRepository',
  ),
);

const medicine = '저는 아침마다 혈압약 5mg을 먹어요.';
const kept = '기억에 저장했어요 | 보기';

describe('a memory that the person changes by hand', () => {
  test.each([
    [APPLE_PROVIDER_ID, 'corrects'],
    ['anthropic-api', 'corrects'],
    ['anthropic-api', 'removes'],
  ])('is what its line shows: %s %s', async (provider, how) => {
    const f = await tellInApp(provider, {
      model: { changes: [savedWords(medicine)] },
      options: ({ storage }) => ({
        readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
          async () => storage,
        ),
        restoreSessionPage: async () => {
          throw new Error('Expected the saved history display reader.');
        },
      }),
    });
    jest
      .mocked(openLocalStorage)
      .mockResolvedValue(createRecordRepository(f.database));
    try {
      await f.tell(medicine);
      expect(f.lines()).toEqual([kept]);
      await act(async () => f.cover(true));
      const memories = await openLocalManualHistoryRepository();
      const [note] = await memories.list();
      let next: string | undefined;
      // The store takes a moment, and the line stays while it does.
      let read = () => {};
      jest.mocked(openLocalAgentMemoryDatabase).mockReturnValue(
        new Promise(resolve => {
          read = () => resolve(f.database);
        }),
      );
      await act(async () => {
        if (how === 'removes') await memories.delete(note!.id);
        else
          next = (
            await memories.correct(note!.id, {
              ...note!,
              details: '저는 혈압약 7mg을 먹어요.',
            })
          ).id;
      });
      await act(async () => f.cover(false));
      if (next) expect(f.lines()).toEqual([kept]);
      await act(async () => read());
      await settle();
      if (!next) {
        expect(f.lines()).toEqual(['기억에 저장했어요']);
        return;
      }
      expect(f.lines()).toEqual(['기억에 저장했어요 | 보기']);
      await f.press('보기');
      expect(f.open).toHaveBeenLastCalledWith({
        kind: 'manual_history',
        id: next,
      });
    } finally {
      await f.close();
    }
  });
});

describe('a record that the person changes by hand', () => {
  let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
  beforeEach(async () => {
    f = await conversationChangeFixture();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    f.close();
  });
  const changed = async (message: string, words: string, text: string) => {
    const { requestId } = await f.say(message, [
      change(words, text, message, 'record'),
    ]);
    const shown = await shownChangeLines(f.database, [requestId], jest.fn());
    expect(shown.lines()).toEqual(['기록을 수정했어요 | 보기']);
    return shown;
  };

  test('moves a visit', async () => {
    const id = await addAppointment(
      f.database,
      '서울내과',
      localTime(3, 10).at,
    );
    const shown = await changed(
      '병원 예약 이름을 한강내과로 고쳐 줘.',
      '예약',
      '한강내과',
    );
    const visits = withAppointmentChangeEvents(
      createAppointmentRepository(
        createRecordRepository(f.database),
        f.database,
      ),
    );
    await act(async () => {
      await visits.update(id, { effectiveAt: localTime(5, 10).at });
    });
    await settle();
    expect(shown.lines()).toEqual(['기록을 수정했어요 | 보기']);
    await shown.close();
  });

  test.each([
    ['edits', '기록을 수정했어요 | 보기'],
    ['removes', '기록을 수정했어요'],
  ])('%s a meal', async (how, line) => {
    const id = await addMeal(f.database, ['김치찌개'], localTime(-1, 12).at);
    // The screen of the meal is open before the conversation is drawn.
    const diet = createDietRepository(
      async () => f.database,
      fakeNative().native,
    );
    const { result } = await renderHook(() => {
      const [{ revision }, session] = useDietSession();
      return useMealDetail(diet, session, id, revision);
    });
    await settle();
    const shown = await changed(
      '김치찌개를 된장찌개로 고쳐 줘.',
      '김치찌개',
      '된장찌개',
    );
    const { meal } = (await readMeal(f.database, id))!;
    await act(async () => {
      if (how === 'removes')
        await result.current.write(() =>
          diet.deleteMeal(id, new Date().toISOString()),
        );
      else
        await result.current.save({
          ...meal,
          menuItems: meal.menuItems.map(item => ({ ...item, name: '국수' })),
        });
    });
    await settle();
    expect(shown.lines()).toEqual([line]);
    await shown.close();
  });
});
