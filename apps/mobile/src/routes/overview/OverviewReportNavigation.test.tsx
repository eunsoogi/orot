import { formatDateTime, t } from '../../i18n';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../../layout/pageHeadingPresentation';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import {
  OverviewAllHistoryEligibility,
  OverviewReportDetail,
  OverviewReportLauncher,
} from './OverviewReportNavigation';
import { OverviewHealthPatternLauncher } from './OverviewHealthPatternLauncher';

const kinds = ['possibilities'] as const;
const inlineLabel = 'Synthetic shared capsule';
const decemberInstant = '2026-12-10T00:00:00.000Z';
const decemberLabel = `기록 시각: ${formatDateTime(new Date(decemberInstant))}`;

function Fixture({
  saved,
  busy,
  disabled,
  readFailed,
  create,
  retry,
  openSource,
}: {
  saved?: boolean;
  busy?: boolean;
  disabled?: boolean;
  readFailed?: boolean;
  create: () => void;
  retry: () => void;
  openSource: () => void;
}) {
  const [kind, setKind] = useState<(typeof kinds)[number]>();
  return kind ? (
    <>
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
          disabled={disabled}
          onPress={create}
        />
      </OverviewReportDetail>
      <OverviewArtifactCreateAction
        title={inlineLabel}
        testID="inline-create"
        capsule
        busy={busy}
        disabled={disabled}
        onPress={create}
      />
    </>
  ) : (
    <>
      {kinds.map(item => (
        <OverviewReportLauncher
          key={item}
          kind={item}
          savedDate={saved ? decemberInstant : undefined}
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
    const launcher = () => screen.getByTestId(`overview-open-analysis-${kind}`);
    expect(launcher()).toHaveStyle({
      gap: appSpacing.sm,
      minHeight: 44,
      paddingHorizontal: appSpacing.lg,
      paddingVertical: appSpacing.md,
    });
    await fireEvent.press(launcher());
    expect(screen.getByTestId(`overview-analysis-${kind}`)).toHaveStyle({
      paddingHorizontal: pageHeadingHorizontalInset,
    });
    expect(screen.getByText('비서의 분석')).toBeVisible();
    expect(actions.create).not.toHaveBeenCalled();
    expect(await screen.findByText('아직 만든 분석이 없어요.')).toBeVisible();
    const capsuleStyle = (label: string) =>
      StyleSheet.flatten(screen.getByText(label).parent?.props.style);
    const expectSharedCapsule = (label: string, inactive = false) => {
      const inline = capsuleStyle(inlineLabel);
      expect(inline).toMatchObject({ minWidth: 132 });
      expect(capsuleStyle(label)).toEqual(
        inactive ? { ...inline, borderWidth: 0 } : inline,
      );
      expect(screen.getByRole('button', { name: label })).toHaveStyle({
        minHeight: 44,
      });
    };
    expectSharedCapsule('분석하기');
    await fireEvent.press(screen.getByRole('button', { name: '분석하기' }));
    expect(actions.create).toHaveBeenCalledTimes(1);

    await view.rerender(<Fixture {...actions} saved busy />);
    expect(screen.getByText('synthetic saved source')).toBeVisible();
    expectSharedCapsule('분석 중', true);
    expect(
      screen.getAllByTestId('analysis-create-progress', {
        includeHiddenElements: true,
      }),
    ).toHaveLength(1);
    const busy = screen.getByRole('button', { name: '분석 중' });
    expect(busy).toBeDisabled();
    await fireEvent.press(busy);
    expect(actions.create).toHaveBeenCalledTimes(1);

    await view.rerender(<Fixture {...actions} saved disabled />);
    expectSharedCapsule('분석하기', true);
    expect(screen.getByRole('button', { name: '분석하기' })).toBeDisabled();
    expect(
      screen.queryByTestId('analysis-create-progress', {
        includeHiddenElements: true,
      }),
    ).toBeNull();

    await view.rerender(<Fixture {...actions} saved />);
    expectSharedCapsule('분석하기');
    await fireEvent.press(screen.getByText('synthetic saved source'));
    expect(actions.openSource).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('overview-analysis-back'));
    expect(screen.queryByText('synthetic saved source')).toBeNull();
    expect(screen.getAllByText(decemberLabel)).toHaveLength(1);
    expect(launcher()).toHaveStyle({
      gap: appSpacing.sm,
      minHeight: 44,
      paddingHorizontal: appSpacing.lg,
      paddingVertical: appSpacing.md,
    });
    await fireEvent.press(launcher());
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

test('only proven absence disables an empty launcher; saved and unread reports remain reachable', async () => {
  const open = jest.fn();
  const renderTile = (
    receipt?: 'verified-empty' | 'unavailable' | 'ready',
    savedDate?: string,
  ) => (
    <OverviewAllHistoryEligibility.Provider value="verified-empty">
      <OverviewReportLauncher
        kind="possibilities"
        receipt={receipt}
        savedDate={savedDate}
        onOpen={open}
      />
    </OverviewAllHistoryEligibility.Provider>
  );
  const view = await render(renderTile('verified-empty'));
  const launcher = () =>
    screen.getByTestId('overview-open-analysis-possibilities');
  expect(screen.getByText('건강 기록이 필요해요')).toBeVisible();
  expect(launcher()).toBeDisabled();
  await fireEvent.press(launcher());
  expect(open).not.toHaveBeenCalled();

  for (const receipt of [undefined, 'unavailable', 'ready'] as const) {
    await view.rerender(renderTile(receipt));
    expect(launcher()).toBeEnabled();
    expect(screen.queryByText('건강 기록이 필요해요')).toBeNull();
  }
  await view.rerender(renderTile('ready', decemberInstant));
  expect(screen.getByText(decemberLabel)).toBeVisible();
  await fireEvent.press(launcher());
  expect(open).toHaveBeenCalledTimes(1);
});

test('the old Summary slot opens Health Pattern Finder without a saved summary read or receipt', async () => {
  const open = jest.fn();
  const record = jest.fn(() => () => {});
  const scope = { record, selection: () => () => {} };
  await render(
    <StartupOverviewViewReceipts.Provider value={scope}>
      <OverviewHealthPatternLauncher onOpen={open} />
    </StartupOverviewViewReceipts.Provider>,
  );
  const launcher = screen.getByTestId('overview-open-analysis-health-summary');
  expect(screen.getByRole('button', { name: t('healthPatterns.title') })).toBe(
    launcher,
  );
  // Health Record Summary was removed: no saved date and no create action.
  expect(screen.queryByText(/기록 시각:/)).toBeNull();
  expect(screen.queryByText('건강 기록 요약')).toBeNull();
  expect(
    screen.queryByTestId('overview-artifact-health-summary-create'),
  ).toBeNull();
  // At a Glance starts no summary read, so this slot holds no startup group.
  expect(record).not.toHaveBeenCalled();
  await fireEvent.press(launcher);
  expect(open).toHaveBeenCalledTimes(1);
});
