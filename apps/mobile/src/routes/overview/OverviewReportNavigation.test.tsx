import { formatDateTime } from '../../i18n';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import {
  savedHealthSummaryLauncher,
  type HealthSummaryResult,
} from '../../ragConversation/healthSummary';
import { pageHeadingHorizontalInset } from '../../layout/pageHeadingPresentation';
import { OverviewArtifactCreateAction } from './OverviewArtifactCreateAction';
import { OverviewArtifactStatus } from './OverviewArtifactStatus';
import {
  OverviewAllHistoryEligibility,
  OverviewReportDetail,
  OverviewReportLauncher,
  type OverviewReportKind,
} from './OverviewReportNavigation';

const kinds = ['health-summary', 'possibilities'] as const;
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
  const [kind, setKind] = useState<OverviewReportKind>();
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
    expect(screen.getAllByText(decemberLabel)).toHaveLength(2);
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

test.each([
  ['2026-10-03T00:00:00Z', true],
  ['2026-10-05T00:00:00Z', false],
] as const)(
  'projects only the genuine saved Summary range (%s)',
  async (fromInclusive, recent) => {
    const summary = {
      analysis: {
        savedSummary: { status: 'saved', createdAt: '2026-10-10T00:00:00Z' },
      },
      reference: {
        window: {
          fromInclusive,
          toExclusive: '2026-10-10T00:00:00Z',
          timeZone: 'UTC',
        },
      },
    } as HealthSummaryResult;
    await render(
      <OverviewReportLauncher
        kind="health-summary"
        summarySaved={savedHealthSummaryLauncher(summary)}
        onOpen={jest.fn()}
      />,
    );
    const date = `기록 시각: ${formatDateTime(new Date('2026-10-10T00:00:00Z'))}`;
    expect(
      screen.getByText(recent ? `지난 7일 기록 · ${date}` : date),
    ).toBeVisible();
  },
);
