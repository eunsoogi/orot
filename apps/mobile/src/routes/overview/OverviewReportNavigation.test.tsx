import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { appSpacing } from '../../layout/appSpacing';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { useState } from 'react';
import { Text } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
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
    expect(screen.getByTestId(`overview-analysis-${kind}`)).toHaveStyle({
      paddingHorizontal: pageHeadingHorizontalInset,
    });
    expect(screen.getByText('비서의 분석')).toBeVisible();
    expect(actions.create).not.toHaveBeenCalled();
    expect(await screen.findByText('아직 만든 분석이 없어요.')).toBeVisible();
    await fireEvent.press(screen.getByRole('button', { name: '분석하기' }));
    expect(actions.create).toHaveBeenCalledTimes(1);

    await view.rerender(<Fixture {...actions} saved busy />);
    expect(screen.getByText('synthetic saved source')).toBeVisible();
    const capsule = () => screen.getByTestId('analysis-create-capsule');
    expect(capsule()).toHaveStyle({
      backgroundColor: appColors.background,
      borderColor: appColors.border,
      borderWidth: 1,
      borderRadius: appRadii.full,
    });
    const busy = screen.getByRole('button', { name: '분석 중' });
    expect(busy).toBeDisabled();
    await fireEvent.press(busy);
    expect(actions.create).toHaveBeenCalledTimes(1);

    await view.rerender(<Fixture {...actions} saved disabled />);
    expect(capsule()).toHaveStyle({
      borderColor: appColors.secondary,
      borderRadius: appRadii.full,
    });
    expect(screen.getByRole('button', { name: '분석하기' })).toBeDisabled();

    await view.rerender(<Fixture {...actions} saved />);
    expect(capsule()).toHaveStyle({
      borderWidth: 1,
      borderRadius: appRadii.full,
    });
    await fireEvent.press(screen.getByText('synthetic saved source'));
    expect(actions.openSource).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('overview-analysis-back'));
    expect(screen.queryByText('synthetic saved source')).toBeNull();
    expect(screen.getAllByText('12/10에 저장한 보고서')).toHaveLength(2);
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
  await view.rerender(renderTile('ready', '2026-12-10T00:00:00.000Z'));
  expect(screen.getByText('12/10에 저장한 보고서')).toBeVisible();
  await fireEvent.press(launcher());
  expect(open).toHaveBeenCalledTimes(1);
});

test.each([
  ['2026-10-03T00:00:00Z', '지난 7일 기록'],
  ['2026-10-05T00:00:00Z', '10/10에 저장한 보고서'],
] as const)(
  'projects only the genuine saved Summary range (%s)',
  async (fromInclusive, title) => {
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
    expect(screen.getByText(title)).toBeVisible();
  },
);

test.each(kinds)(
  '%s groups only admitted empty analysis with its one typed action',
  async kind => {
    const create = jest.fn();
    const id =
      kind === 'health-summary'
        ? 'overview-artifact-health-summary'
        : 'overview-possibility-artifact';
    const draw = ({
      status = 'empty',
      admitted = true,
      busy = false,
      blocked = false,
      detail = true,
      displayOnly = false,
    }: {
      status?: 'empty' | 'error' | 'loading';
      admitted?: boolean;
      busy?: boolean;
      blocked?: boolean;
      detail?: boolean;
      displayOnly?: boolean;
    } = {}) => {
      const body =
        kind === 'health-summary' ? (
          <OverviewArtifactWidget
            intent="health-summary"
            state={{ status }}
            onCreate={create}
            disabled={blocked || busy}
            actionBusy={busy}
            displayOnly={displayOnly}
            verifiedEmptyAnalysis={admitted}
          />
        ) : (
          <OverviewPossibilityArtifact
            artifact={{
              state: status,
              canCreate: !blocked && !busy,
              actionBusy: busy,
              create,
            }}
            displayOnly={displayOnly}
            verifiedEmptyAnalysis={admitted}
          />
        );
      return detail ? (
        <OverviewReportDetail kind={kind} onBack={jest.fn()}>
          {body}
        </OverviewReportDetail>
      ) : (
        body
      );
    };
    const view = await render(draw());
    const panel = () => screen.getByTestId(id);
    const label = '아직 만든 분석이 없어요.';
    const action = () =>
      within(panel()).getByRole('button', { name: '분석하기' });
    expect(panel()).toHaveStyle({
      alignSelf: 'stretch',
      backgroundColor: appColors.primarySoft,
      padding: appSpacing.lg,
      borderRadius: appRadii.card,
    });
    expect(within(panel()).getByText(label)).toHaveStyle({
      color: appColors.text,
      fontWeight: '600',
    });
    await fireEvent.press(action());
    expect(create).toHaveBeenCalledTimes(1);
    if (kind === 'health-summary') expect(create).toHaveBeenCalledWith(kind);

    await view.rerender(draw({ busy: true }));
    expect(panel()).toHaveStyle({ backgroundColor: appColors.primarySoft });
    const starting = within(panel()).getByRole('button', { name: '분석 중' });
    expect(starting).toBeDisabled();
    await fireEvent.press(starting);
    expect(create).toHaveBeenCalledTimes(1);
    expect(
      within(panel()).getAllByTestId(/-progress$/, {
        includeHiddenElements: true,
      }),
    ).toHaveLength(1);
    for (const props of [
      { admitted: false },
      { blocked: true },
      { status: 'error' as const },
      { status: 'loading' as const },
      { detail: false },
      { displayOnly: true },
    ]) {
      await view.rerender(draw(props));
      expect(panel()).not.toHaveStyle({
        backgroundColor: appColors.primarySoft,
      });
    }
  },
);
