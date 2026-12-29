import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appButtonSizeGeometry } from '../../layout/appButtonGeometry';
import * as sharedButton from '../../layout/AppButton';
import { ProviderReportedCostSection } from '../ProviderReportedCostSection';
import {
  reportedCostView,
  settleReportedCost,
  type ProviderReportedUsage,
  type ReportedCostRecord,
} from '../providerReportedUsage';
import {
  createProviderUsageOwner,
  type ProviderUsageOwner,
  type UsageProvider,
} from '../providerUsage';

const observedAt = Date.parse('2026-12-24T04:00:00Z');
type Reading = ProviderReportedUsage['readings'][number];
const costReading: Reading = {
  kind: 'cost',
  status: 'available',
  dataRefreshedAt: '2026-12-24T03:00:00Z',
  partial: true,
  metrics: [
    {
      kind: 'cost_before_credits',
      amount: '1.23450000',
      unit: 'currency',
      currency: 'USD',
    },
  ],
};
const report = (
  owner: ProviderUsageOwner,
  reading: Reading,
): ProviderReportedUsage => ({
  owner,
  scope: {
    kind: 'workspace',
    organizationId: 'synthetic-organization',
    workspaceId: 'synthetic-workspace',
    product: 'messages_api',
  },
  source: 'organization_analytics',
  period: {
    startingAt: '2026-12-01T00:00:00Z',
    endingAt: '2026-12-24T04:00:00Z',
  },
  observedAt,
  readings: [reading],
  isCurrent: () => true,
});

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(observedAt);
});
afterEach(() => jest.restoreAllMocks());

function recordsFor(owner: ProviderUsageOwner) {
  const reported = settleReportedCost(
    owner,
    undefined,
    report(owner, costReading),
  );
  const refused = report(owner, {
    kind: 'cost',
    status: 'unavailable',
    reason: 'access',
  });
  const empty = report(owner, {
    kind: 'cost',
    status: 'unavailable',
    reason: 'no_data',
  });
  return [
    undefined,
    reported,
    settleReportedCost(owner, undefined, refused),
    settleReportedCost(owner, undefined, empty),
    settleReportedCost(owner, undefined, undefined),
    settleReportedCost(owner, reported, refused),
    settleReportedCost(owner, reported, empty),
    settleReportedCost(owner, reported, undefined),
  ] satisfies (ReportedCostRecord | undefined)[];
}

async function lines(
  owner: ProviderUsageOwner,
  record: ReportedCostRecord | undefined,
  checking: boolean,
) {
  const view = await render(
    <ProviderReportedCostSection
      scope="합성 범위"
      view={reportedCostView({ owner, record, checking })}
      onCheck={() => {}}
    />,
  );
  const nodes = within(
    screen.getByTestId('provider-reported-usage'),
  ).getAllByText(/./);
  for (const node of nodes) {
    // Each line is its own element and may wrap and grow with Dynamic Type.
    expect(node.props.accessible).not.toBe(false);
    expect(node.props.numberOfLines).toBeUndefined();
    expect(node.props.allowFontScaling).not.toBe(false);
    expect(StyleSheet.flatten(node.props.style).height).toBeUndefined();
  }
  const button = screen.getByTestId('provider-reported-usage-refresh');
  const frame = StyleSheet.flatten(button.props.style);
  expect(frame.minHeight).toBeGreaterThanOrEqual(44);
  expect(frame.minWidth).toBeGreaterThanOrEqual(44);
  expect(frame.height).toBeUndefined();
  // Use the shared filled-button shape for both idle and busy states. A
  // screen-specific inset would narrow the area available to the full label.
  expect(frame).toMatchObject({
    ...appButtonSizeGeometry.regular,
    borderRadius: appButtonSizeGeometry.regular.minHeight / 2,
  });
  const result = nodes.map(node => String(node.props.children));
  await view.unmount();
  return result;
}

test('every provider shows the same wording and order for the same state', async () => {
  // Observe the actual shared component without replacing its rendering.
  const appButton = jest.spyOn(sharedButton, 'AppButton');
  const collect = async (provider: UsageProvider) => {
    const owner = createProviderUsageOwner(provider);
    const all: string[][] = [];
    for (const record of recordsFor(owner))
      for (const checking of [false, true])
        all.push(await lines(owner, record, checking));
    return all;
  };
  const first = await collect('anthropic-api');
  expect(await collect('openai-api')).toEqual(first);
  const refreshActions = appButton.mock.calls
    .map(([props]) => props)
    .filter(props => props.testID === 'provider-reported-usage-refresh');
  expect(refreshActions.length).toBeGreaterThanOrEqual(first.length * 2);
  for (const props of refreshActions) expect(props).not.toHaveProperty('style');
  // Without an earlier cost, the settled states and the two open states all differ.
  const distinct = [0, 1, 2, 4, 6, 8].map(index => first[index]!.join('\n'));
  expect(new Set(distinct).size).toBe(6);
});

test('only a failed check is an error, and only a settled one marks the cost as earlier', async () => {
  const owner = createProviderUsageOwner('anthropic-api');
  for (const record of recordsFor(owner))
    for (const checking of [false, true]) {
      const view = reportedCostView({ owner, record, checking });
      const rendered = await render(
        <ProviderReportedCostSection
          scope="합성 범위"
          view={view}
          onCheck={() => {}}
        />,
      );
      const failed = view.state === 'failed';
      const state = screen.queryByTestId('provider-reported-usage-state');
      expect(state === null).toBe(view.state === 'reported');
      if (state) {
        expect(state.props.accessibilityRole).toBe(
          failed ? 'alert' : undefined,
        );
        expect(StyleSheet.flatten(state.props.style).color).toBe(
          failed ? appColors.danger : appColors.secondary,
        );
      }
      const earlier = screen.queryByText('위 비용은 이전에 확인한 값이에요.');
      expect(earlier !== null).toBe(
        !!view.cost && ['refused', 'no_data', 'failed'].includes(view.state),
      );
      await rendered.unmount();
    }
});

test('no settled result or earlier cost from another owner can be shown', () => {
  const owner = createProviderUsageOwner('anthropic-api');
  const foreign = createProviderUsageOwner('anthropic-api');
  for (const record of recordsFor(owner)) {
    expect(
      reportedCostView({ owner: foreign, record, checking: false }),
    ).toEqual({
      state: 'not_checked',
      checkedBefore: false,
      cost: undefined,
    });
  }
});

test('a retired provider receipt cannot become a new historical cost', () => {
  const owner = createProviderUsageOwner('anthropic-api');
  const value = { ...report(owner, costReading), isCurrent: () => false };
  const record = settleReportedCost(owner, undefined, value);
  expect(reportedCostView({ owner, record, checking: false })).toEqual({
    state: 'failed',
    checkedBefore: true,
    cost: undefined,
  });
});

test('a period notice is independent of provider and cannot count as or replace the owner of an actual check', () => {
  const first = createProviderUsageOwner('anthropic-api');
  const second = createProviderUsageOwner('openai-api');
  const availableAt = Date.parse('2027-01-01T01:00:00Z');
  for (const owner of [first, second]) {
    const notice = { owner, availableAt };
    expect(
      reportedCostView({ owner, record: undefined, checking: false, notice }),
    ).toEqual({
      state: 'awaiting_period',
      checkedBefore: false,
      cost: undefined,
      availableAt,
    });
    const [, record] = recordsFor(owner);
    const prior = reportedCostView({ owner, record, checking: false });
    expect(
      reportedCostView({ owner, record, checking: false, notice }),
    ).toEqual({
      ...prior,
      state: 'awaiting_period',
      availableAt,
    });
    expect(
      reportedCostView({
        owner: owner === first ? second : first,
        record,
        checking: false,
        notice,
      }),
    ).toEqual({ state: 'not_checked', checkedBefore: false, cost: undefined });
  }
});
