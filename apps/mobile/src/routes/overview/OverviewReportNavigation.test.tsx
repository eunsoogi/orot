import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Text } from 'react-native';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import {
  OverviewReportDetail,
  OverviewReportLauncher,
  type OverviewReportKind,
} from './OverviewReportNavigation';

const kinds = ['health-summary', 'possibilities'] as const;
function Fixture({
  saved,
  busy,
  readFailed,
  create,
  retry,
  openSource,
}: {
  saved?: boolean;
  busy?: boolean;
  readFailed?: boolean;
  create: () => void;
  retry: () => void;
  openSource: () => void;
}) {
  const [kind, setKind] = useState<OverviewReportKind>();
  return kind ? (
    <OverviewReportDetail kind={kind} onBack={() => setKind(undefined)}>
      {saved ? (
        <Text onPress={openSource}>synthetic saved source</Text>
      ) : (
        <OverviewArtifactStatus
          intent={kind}
          status={readFailed ? 'error' : 'empty'}
          onRetry={retry}
          testID="analysis-artifact"
        />
      )}
      <OverviewArtifactCreateAction
        title="legacy title"
        testID="analysis-create"
        busy={busy}
        onPress={create}
      />
    </OverviewReportDetail>
  ) : (
    <>
      {kinds.map(item => (
        <OverviewReportLauncher
          key={item}
          kind={item}
          savedDate={saved ? '2026-12-10T00:00:00.000Z' : undefined}
          onOpen={() => setKind(item)}
        />
      ))}
    </>
  );
}

test.each(kinds)(
  '%s opens without running, and uses the shared analysis action',
  async kind => {
    const actions = {
      create: jest.fn(),
      retry: jest.fn(),
      openSource: jest.fn(),
    };
    const view = await render(<Fixture {...actions} />);
    expect(screen.queryByText('아직 만든 분석이 없어요.')).toBeNull();
    await fireEvent.press(screen.getByTestId(`overview-open-analysis-${kind}`));
    expect(actions.create).not.toHaveBeenCalled();
    expect(await screen.findByText('아직 만든 분석이 없어요.')).toBeVisible();
    await fireEvent.press(screen.getByRole('button', { name: '분석하기' }));
    expect(actions.create).toHaveBeenCalledTimes(1);

    await view.rerender(<Fixture {...actions} saved busy />);
    expect(screen.getByText('synthetic saved source')).toBeVisible();
    const busy = screen.getByRole('button', { name: '분석 중' });
    expect(busy).toBeDisabled();
    await fireEvent.press(busy);
    expect(actions.create).toHaveBeenCalledTimes(1);

    await view.rerender(<Fixture {...actions} saved />);
    await fireEvent.press(screen.getByText('synthetic saved source'));
    expect(actions.openSource).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('overview-analysis-back'));
    expect(screen.queryByText('synthetic saved source')).toBeNull();
    expect(screen.getAllByText('12/10')).toHaveLength(2);
    await fireEvent.press(screen.getByTestId(`overview-open-analysis-${kind}`));
    expect(screen.getByText('synthetic saved source')).toBeVisible();
    expect(actions.create).toHaveBeenCalledTimes(1);
  },
);

test('a read failure is never presented as verified empty', async () => {
  const actions = {
    create: jest.fn(),
    retry: jest.fn(),
    openSource: jest.fn(),
  };
  await render(<Fixture readFailed {...actions} />);
  await fireEvent.press(
    screen.getByTestId('overview-open-analysis-possibilities'),
  );
  expect(screen.queryByText('아직 만든 분석이 없어요.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '다시 불러오기' }));
  expect(actions.retry).toHaveBeenCalledTimes(1);
  expect(actions.create).not.toHaveBeenCalled();
});
