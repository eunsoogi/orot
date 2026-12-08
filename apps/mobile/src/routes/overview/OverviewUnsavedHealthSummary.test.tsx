import { fireEvent, render, screen } from '@testing-library/react-native';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { readOverviewHealthSummary } from './overviewHealthSummaryRead';

const reference = {
  summaryId: 'synthetic-summary',
  window: {
    fromInclusive: '2026-10-01T00:00:00Z',
    toExclusive: '2026-10-05T00:00:00Z',
    timeZone: 'UTC',
  },
};

test.each([
  ['failed', '최근 요약을 저장하지 못했어요.'],
  ['source_unavailable', '원본을 확인하지 못해 최근 요약을 저장하지 못했어요.'],
] as const)(
  'an unsaved Summary (%s) is a polite save outcome, not a read alert',
  async (reason, copy) => {
    const retry = jest.fn();
    const create = jest.fn();
    await render(
      <OverviewArtifactWidget
        intent="health-summary"
        state={{ status: 'unsaved', reason, saveRetry: { retry, busy: false } }}
        onCreate={create}
      />,
    );
    expect(screen.getByText(copy)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.queryByText('저장한 건강 기록 요약을 불러오지 못했어요.'),
    ).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: '저장 다시 시도' }),
    );
    expect(retry).toHaveBeenCalledTimes(1);
    await fireEvent.press(
      screen.getByRole('button', { name: '건강 기록 요약 만들기' }),
    );
    expect(create).toHaveBeenCalledWith('health-summary');
  },
);

test('an unsaved Summary without a live retry offers only creation', async () => {
  await render(
    <OverviewArtifactWidget
      intent="health-summary"
      state={{ status: 'unsaved', reason: 'failed' }}
      onCreate={jest.fn()}
    />,
  );
  expect(screen.getByText('최근 요약을 저장하지 못했어요.')).toBeVisible();
  expect(screen.queryByRole('button', { name: '저장 다시 시도' })).toBeNull();
});

test('a busy save retry cannot be pressed again', async () => {
  const retry = jest.fn();
  await render(
    <OverviewArtifactWidget
      intent="health-summary"
      state={{
        status: 'unsaved',
        reason: 'failed',
        saveRetry: { retry, busy: true },
      }}
      onCreate={jest.fn()}
    />,
  );
  await fireEvent.press(
    screen.getByTestId('overview-artifact-health-summary-retry-save'),
  );
  expect(retry).not.toHaveBeenCalled();
});

test('the reader reports an unsaved candidate without opening the archive', async () => {
  const open = jest.fn();
  await expect(
    readOverviewHealthSummary(
      open,
      { id: 'synthetic-session', version: 1 },
      { id: 'synthetic-turn', reference, unsaved: 'source_unavailable' },
      () => true,
    ),
  ).resolves.toEqual({ status: 'unsaved', reason: 'source_unavailable' });
  expect(open).not.toHaveBeenCalled();
});
