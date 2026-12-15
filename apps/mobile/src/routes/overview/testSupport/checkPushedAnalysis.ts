import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { t } from '../../../i18n';
import { overviewArtifactCopy } from '../overviewArtifactCopy';
import type { OverviewReportKind } from '../OverviewReportNavigation';

/** Hold the real request at the synthetic provider so the assertion cannot
 * accidentally sample a saved body or an ordinary composer send. */
export async function checkPushedAnalysis<A extends unknown[], R>(
  kind: OverviewReportKind,
  provider: jest.Mock<Promise<R>, A>,
  body: string,
  siblingDetailTestId?: string,
) {
  const stock = provider.getMockImplementation()!;
  let entered!: () => void;
  const started = new Promise<void>(resolve => {
    entered = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  provider.mockImplementationOnce(async (...args) => {
    entered();
    await gate;
    return stock(...args);
  });
  const root = screen.getByTestId('navigation-route-scroll');
  const launcher = (name: OverviewReportKind) =>
    screen.getByTestId('overview-open-analysis-' + name);
  const other = kind === 'possibilities' ? 'health-summary' : 'possibilities';
  // The live summary launcher now opens Pattern Finder, while legacy callers
  // still exercise their earlier sibling in compatibility fixtures.
  const siblingDetail = siblingDetailTestId ?? 'overview-analysis-' + other;
  const before = launcher(kind).props.accessibilityHint;
  const unchanged = launcher(other).props.accessibilityHint;
  await fireEvent.scroll(root, {
    nativeEvent: { contentOffset: { y: 120, x: 0 } },
  });
  await fireEvent.press(launcher(kind));
  const action =
    kind === 'possibilities'
      ? 'overview-create-possibility'
      : 'overview-artifact-health-summary-create';
  const detail = () => screen.getByTestId('overview-analysis-' + kind);
  await waitFor(() => expect(screen.getByTestId(action)).toBeEnabled());
  let pressed: Promise<unknown> | undefined;
  try {
    await act(async () => {
      pressed = fireEvent.press(screen.getByTestId(action));
      await started;
    });
    const expectRunning = () => {
      expect(within(detail()).getByText('분석 중')).toBeVisible();
      expect(screen.getByTestId(action)).toBeDisabled();
      expect(screen.getByTestId('assistant-current-activity')).toBeVisible();
      expect(screen.getByTestId('assistant-floating-identity')).toBeVisible();
      expect(screen.getByTestId('overview-assistant-reply')).toBeVisible();
      expect(screen.getByTestId('overview-assistant-reply')).toHaveTextContent(
        t(overviewArtifactCopy[kind].generating),
      );
      expect(screen.getByTestId(action).props.accessibilityState.busy).toBe(
        true,
      );
    };
    expectRunning();
    // A retained conversation outlives the popped screen, but neither the
    // dashboard nor a sibling report owns this in-flight acknowledgement.
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(screen.queryByTestId('overview-assistant-reply')).toBeNull();
    await fireEvent.press(launcher(other));
    expect(await screen.findByTestId(siblingDetail)).toBeVisible();
    expect(screen.queryByTestId('overview-assistant-reply')).toBeNull();
    expect(screen.queryByText('분석 중')).toBeNull();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await fireEvent.press(launcher(kind));
    await waitFor(() => expect(screen.getByTestId(action)).toBeDisabled());
    expectRunning();
    await fireEvent.press(screen.getByTestId(action));
    expect(provider).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => {
      release();
      await pressed;
    });
  }
  expect(await within(detail()).findByText(body)).toBeVisible();
  expect(screen.queryByTestId('overview-assistant-reply')).toBeNull();
  // The compact detail exposes Back. Root tabs are available on return.
  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(screen.getByTestId('navigation-route-scroll')).toBe(root);
  await waitFor(() =>
    expect(launcher(kind).props.accessibilityHint).not.toBe(before),
  );
  expect(launcher(other).props.accessibilityHint).toBe(unchanged);
  await fireEvent.press(screen.getByTestId('navigation-tab-records'));
  expect(
    await screen.findByTestId('records-open-health-library'),
  ).toBeVisible();
  await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
  expect(screen.getByTestId('navigation-route-scroll')).toBe(root);
  await fireEvent.press(launcher(kind));
  expect(await within(detail()).findByText(body)).toBeVisible();
  expect(provider).toHaveBeenCalledTimes(1);
}
