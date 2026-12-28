import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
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
  const reported = settleReportedCost(undefined, report(owner, costReading));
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
    settleReportedCost(undefined, refused),
    settleReportedCost(undefined, empty),
    settleReportedCost(undefined, undefined),
    settleReportedCost(reported, refused),
    settleReportedCost(reported, empty),
    settleReportedCost(reported, undefined),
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
  const result = nodes.map(node => String(node.props.children));
  await view.unmount();
  return result;
}

test('every provider shows the same wording and order for the same state', async () => {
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
  // Without an earlier cost, the settled states and the two open states all differ.
  const distinct = [0, 1, 2, 4, 6, 8].map(index => first[index]!.join('\n'));
  expect(new Set(distinct).size).toBe(6);
});

test('a cost from another owner is never shown and reads as not checked', () => {
  const [, reported] = recordsFor(createProviderUsageOwner('anthropic-api'));
  expect(
    reportedCostView({
      owner: createProviderUsageOwner('anthropic-api'),
      record: reported,
      checking: false,
    }),
  ).toEqual({ state: 'not_checked', checkedBefore: false, cost: undefined });
});
