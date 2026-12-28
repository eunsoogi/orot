import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { announceMealsSaved } from '../dietPrompts';
import { pendingRun } from '../testSupport/dietMenuAnalysisSupport';
import { dietMenuAnalysisScreenFixture } from '../testSupport/dietMenuAnalysisScreen';

jest.mock('../dietPrompts', () => ({
  announceMealsSaved: jest.fn(async () => undefined),
}));

let screenFixture: Awaited<ReturnType<typeof dietMenuAnalysisScreenFixture>>;
let fixture: typeof screenFixture.fixture;
let mealIds: readonly string[];
let request: typeof screenFixture.request;
let renderAnalysis: typeof screenFixture.renderAnalysis;

beforeEach(async () => {
  jest.mocked(announceMealsSaved).mockClear();
  screenFixture = await dietMenuAnalysisScreenFixture();
  ({ fixture, mealIds, request, renderAnalysis } = screenFixture);
});

afterEach(() => fixture.close());

test('one meal shows the turning ring and no counter', async () => {
  const run = pendingRun();
  await renderAnalysis(run.analysis, request());
  expect(screen.getByTestId('diet-analysis-progress-number')).toHaveTextContent(
    '…',
  );
  expect(screen.queryByTestId('diet-analysis-counter')).toBeNull();
  expect(await screen.findByTestId('diet-analysis-photos')).toHaveTextContent(
    '사진 1장 분석 중',
  );
  await act(async () =>
    run.end({
      status: 'finished',
      outcomes: [
        {
          mealId: mealIds[0]!,
          status: 'found',
          added: 2,
          overflow: 0,
          photoCount: 1,
          sentCount: 1,
          usedCount: 1,
        },
      ],
    }),
  );
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
  expect(fixture.session.getState().menuResult).toMatchObject({
    mealId: mealIds[0],
    added: 2,
    trigger: 'manual',
  });
});

test('several meals count up and end with the saved alert line', async () => {
  const run = pendingRun();
  await renderAnalysis(
    run.analysis,
    request({
      mealIds,
      trigger: 'registration',
      next: 'saved',
      homeNotice: 'later',
    }),
  );
  expect(screen.getByTestId('diet-analysis-counter')).toHaveTextContent(
    '식사 2개 중 1개',
  );
  const onProgress = run.analysis.run.mock.calls[0]![0].onProgress!;
  await act(async () => onProgress(1, 2));
  expect(screen.getByTestId('diet-analysis-counter')).toHaveTextContent(
    '식사 2개 중 2개',
  );
  await act(async () =>
    run.end({
      status: 'finished',
      outcomes: [
        {
          mealId: mealIds[0]!,
          status: 'found',
          added: 1,
          overflow: 0,
          photoCount: 1,
          sentCount: 1,
          usedCount: 1,
        },
        {
          mealId: mealIds[1]!,
          status: 'not_found',
          photoCount: 1,
          sentCount: 1,
          usedCount: 1,
        },
      ],
    }),
  );
  await waitFor(() =>
    expect(announceMealsSaved).toHaveBeenCalledWith(
      2,
      '식사 1개의 메뉴를 찾아 넣었어요. 1개는 찾지 못했어요.',
    ),
  );
  await waitFor(() =>
    expect(fixture.session.getState().homeNotice).toBe('later'),
  );
});

test('closing the screen stops the requests and ends once', async () => {
  const run = pendingRun();
  const view = await renderAnalysis(
    run.analysis,
    request({ mealIds, trigger: 'registration', next: 'saved' }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
  expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
  expect(run.signal()?.aborted).toBe(true);
  await view.unmount();
  await act(async () => run.end({ status: 'skipped', outcomes: [] }));
  await waitFor(() =>
    expect(announceMealsSaved).toHaveBeenCalledWith(2, undefined),
  );
  expect(announceMealsSaved).toHaveBeenCalledTimes(1);
  // Already closed by `<`: the end does not go back a second time.
  expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
});

test('closing a batch announces it once before the cancelled response and preserves the next request', async () => {
  const run = pendingRun();
  const view = await renderAnalysis(
    run.analysis,
    request({ mealIds, trigger: 'registration', next: 'saved' }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
  await view.unmount();
  expect(announceMealsSaved).toHaveBeenCalledTimes(1);
  const newer = request();
  fixture.session.update({ analysis: newer });
  await act(async () => run.end({ status: 'skipped', outcomes: [] }));
  expect(fixture.session.getState().analysis).toBe(newer);
  expect(announceMealsSaved).toHaveBeenCalledTimes(1);
  expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
});

test.each(['before', 'after'])(
  'a cancelled batch settling %s confirmation cannot move twice',
  async timing => {
    let confirm!: () => void;
    jest.mocked(announceMealsSaved).mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          confirm = resolve;
        }),
    );
    const run = pendingRun();
    await renderAnalysis(
      run.analysis,
      request({ mealIds, trigger: 'registration', next: 'saved' }),
    );
    const skip = screen.getByTestId('diet-analysis-skip');
    await fireEvent.press(skip);
    expect(run.signal()?.aborted).toBe(true);
    expect(announceMealsSaved).toHaveBeenCalledWith(2, undefined);
    await fireEvent.press(skip);
    const settle = () =>
      act(async () => run.end({ status: 'skipped', outcomes: [] }));
    if (timing === 'before') await settle();
    expect(fixture.actions.onBack).not.toHaveBeenCalled();
    await act(async () => confirm());
    expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
    if (timing === 'after') await settle();
    expect(announceMealsSaved).toHaveBeenCalledTimes(1);
    expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
  },
);

test('back during batch acknowledgement does not pop another screen', async () => {
  let confirm!: () => void;
  jest.mocked(announceMealsSaved).mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        confirm = resolve;
      }),
  );
  const run = pendingRun();
  const view = await renderAnalysis(
    run.analysis,
    request({ mealIds, trigger: 'registration', next: 'saved' }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
  await view.unmount();
  await act(async () => confirm());
  await act(async () => run.end({ status: 'skipped', outcomes: [] }));
  expect(announceMealsSaved).toHaveBeenCalledTimes(1);
  expect(fixture.actions.onBack).not.toHaveBeenCalled();
});

const refusals: [string, () => Promise<boolean>][] = [
  ['refused', async () => false],
  ['failed', async () => Promise.reject(new Error('Navigation is busy.'))],
];
test.each(refusals)(
  'skipping goes back again after the first try was %s',
  async (_name, refuse) => {
    fixture.actions.onBack.mockImplementationOnce(refuse);
    const run = pendingRun();
    await renderAnalysis(run.analysis, request());
    const skip = screen.getByTestId('diet-analysis-skip');
    await fireEvent.press(skip);
    await act(async () => run.end({ status: 'skipped', outcomes: [] }));
    // The person decides when to try again; the ended run does not.
    expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
    await fireEvent.press(skip);
    expect(fixture.actions.onBack).toHaveBeenCalledTimes(2);
    await fireEvent.press(skip);
    expect(fixture.actions.onBack).toHaveBeenCalledTimes(2);
  },
);

test('a refused return after the saved alert is tried again without a second alert', async () => {
  fixture.actions.onBack.mockResolvedValueOnce(false);
  const run = pendingRun();
  await renderAnalysis(
    run.analysis,
    request({ mealIds, trigger: 'registration', next: 'saved' }),
  );
  const skip = screen.getByTestId('diet-analysis-skip');
  await fireEvent.press(skip);
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
  await fireEvent.press(skip);
  expect(fixture.actions.onBack).toHaveBeenCalledTimes(2);
  expect(announceMealsSaved).toHaveBeenCalledTimes(1);
});
