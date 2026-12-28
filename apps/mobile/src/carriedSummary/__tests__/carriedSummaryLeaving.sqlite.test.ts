import '../../../test-support/mocks/conversationExecution';
import {
  routeNames,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const earlier = ['앞선 요약 문장입니다.'];

/** Runs `act` at the first transaction, which reads the summary before the
 * new one once the provider is selected. */
function atFirstRead(f: CarriedSummaryHarness, act: () => void) {
  const read = f.database.transaction.bind(f.database);
  const spy = jest.spyOn(f.database, 'transaction');
  spy.mockImplementation(async work => {
    spy.mockRestore();
    act();
    return read(work);
  });
}

describe.each(routeNames)('%s', route => {
  /** Two reports wait, and the app returns with `prepare` in place. */
  const returnWith = (
    prepare: (f: CarriedSummaryHarness) => void,
    check: (f: CarriedSummaryHarness) => Promise<void>,
  ) =>
    withCarriedSummary(routes[route], async f => {
      await f.earlierSummary();
      f.leaveApp();
      await f.daily();
      await f.possibility();
      await settle();
      prepare(f);
      f.enterApp();
      await settle();
      await check(f);
    });
  const sentOnce = async (f: CarriedSummaryHarness) => {
    expect(f.requests).toHaveLength(1);
    expect(f.input().reports).toHaveLength(2);
    expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
    // Another return sends nothing more.
    f.leaveApp();
    f.enterApp();
    await settle();
    expect(f.requests).toHaveLength(1);
  };

  test('when the app leaves while the material is read, the request waits for the return', () =>
    returnWith(
      f => atFirstRead(f, f.leaveApp),
      async f => {
        expect(f.requests).toHaveLength(0);
        expect(await f.summary()).toEqual(earlier);
        f.enterApp();
        await settle();
        await sentOnce(f);
      },
    ));

  test('when the app leaves and returns while the material is read, one request is sent', () =>
    returnWith(
      f =>
        atFirstRead(f, () => {
          f.leaveApp();
          f.enterApp();
        }),
      sentOnce,
    ));

  test('when a read fails because the app left, the request waits for the return', () =>
    returnWith(
      f =>
        atFirstRead(f, () => {
          f.leaveApp();
          throw new Error('Synthetic locked database.');
        }),
      async f => {
        expect(f.requests).toHaveLength(0);
        f.enterApp();
        await settle();
        await sentOnce(f);
      },
    ));

  test('an answer that arrives after the app left is stored and not asked for again', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(async () => {
        f.leaveApp();
        return summaryAnswer('뒤에서 온 요약입니다.');
      });
      await f.daily();
      await settle();
      expect(await f.summary()).toEqual(['뒤에서 온 요약입니다.']);
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(1);
    }));

  test('a request that failed after the app left is not sent again', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(async () => {
        f.leaveApp();
        throw new Error('Synthetic model failure.');
      });
      await f.daily();
      await settle();
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(1);
    }));
});

test.each(['private cloud compute', 'remote'] as const)(
  '%s: when the app leaves while the permission is checked, nothing is sent',
  route =>
    withCarriedSummary(routes[route], async f => {
      await f.earlierSummary();
      await f.possibility();
      f.authorize.mockImplementationOnce(async () => {
        f.leaveApp();
        return 'authorized';
      });
      await settle();
      expect(f.authorize).toHaveBeenCalledTimes(1);
      expect(f.requests).toHaveLength(0);
      expect(await f.summary()).toEqual(earlier);
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(1);
    }),
);
