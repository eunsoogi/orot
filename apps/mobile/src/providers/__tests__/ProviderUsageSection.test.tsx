import { StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { ProviderUsageSection } from '../ProviderUsageSection';
import { createProviderUsageOwner } from '../providerUsage';
import { providerUsageDashboards } from '../apiKey/providerUsageDashboards';
import { appSpacing } from '../../layout/appSpacing';
import { formatDateTime } from '../../i18n';

test('without an admitted meter, connected details preserve both unknown rows and a provider link', async () => {
  await render(<ProviderUsageSection provider="chatgpt" />);
  expect(screen.getByTestId('provider-usage-fiveHour')).toBeVisible();
  expect(screen.getByTestId('provider-usage-weekly')).toBeVisible();
  expect(
    screen.getByRole('link', { name: '제공자에서 사용량 확인' }),
  ).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(providerUsageDashboards.chatgpt[0]?.url).toBe(
    'https://chatgpt.com/settings/usage',
  );
});

test('switching, rotating and disconnecting cannot publish late windows or remove the new account 5-hour row', async () => {
  const a = createProviderUsageOwner('chatgpt');
  const b = createProviderUsageOwner('chatgpt');
  const rotated = createProviderUsageOwner('chatgpt');
  const resetsAt = '2035-06-08T08:30:00Z';
  const snapshot = {
    owner: a,
    status: 'ready',
    observedAt: Date.now() - 60_000,
    validUntil: Date.now() + 600_000,
    kind: 'chatgpt_windows',
    fiveHour: { status: 'not_applicable' },
    weekly: { status: 'available', usedPercent: 12, resetsAt },
  } as const;
  const panel = (currentOwner?: typeof a) => (
    <ProviderUsageSection
      provider="chatgpt"
      currentOwner={currentOwner}
      snapshot={snapshot}
    />
  );
  const view = await render(panel(a));
  expect(screen.queryByTestId('provider-usage-fiveHour')).toBeNull();
  expect(screen.getByRole('progressbar', { name: '주간 한도' })).toHaveProp(
    'accessibilityValue',
    { min: 0, max: 100, now: 88, text: '88% 남음' },
  );
  expect(
    screen.getByText(formatDateTime(new Date(resetsAt)) + '에 초기화'),
  ).toBeVisible();
  await view.rerender(panel(b));
  expect(screen.getByTestId('provider-usage-fiveHour')).toBeVisible();
  expect(screen.queryByText('88% 남음')).toBeNull();
  await view.rerender(
    <ProviderUsageSection
      provider="chatgpt"
      currentOwner={b}
      snapshot={{ ...snapshot, owner: b }}
    />,
  );
  expect(screen.getByText('88% 남음')).toBeVisible();
  await view.rerender(
    <ProviderUsageSection
      provider="chatgpt"
      currentOwner={rotated}
      snapshot={{ ...snapshot, owner: b }}
    />,
  );
  expect(screen.getByTestId('provider-usage-fiveHour')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
  await view.rerender(panel());
  expect(screen.getByTestId('provider-usage-fiveHour')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
  await view.rerender(<></>);
  expect(screen.queryByTestId('provider-usage-section')).toBeNull();
});

test('API usage never renders a lone value; an admitted credit grant pair renders both', async () => {
  const currentOwner = createProviderUsageOwner('openai-api');
  const used = {
    evidence: 'provider_credit_grant',
    unit: 'credits',
    grant: 'verified',
    period: 'current',
    value: 2,
  } as const;
  const snapshot = {
    owner: currentOwner,
    status: 'ready',
    observedAt: Date.now() - 60_000,
    validUntil: Date.now() + 600_000,
    kind: 'credit_grant',
    used,
  } as const;
  const panel = (
    maximum?: typeof used | (Omit<typeof used, 'value'> & { value: number }),
  ) => (
    <ProviderUsageSection
      provider="openai-api"
      currentOwner={currentOwner}
      snapshot={{ ...snapshot, maximum }}
    />
  );
  const view = await render(panel());
  expect(screen.queryByText('2 크레딧')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  await view.rerender(panel({ ...used, value: 10 }));
  expect(screen.getByText('2 크레딧 / 10 크레딧')).toBeVisible();
  expect(screen.getByRole('progressbar', { name: '크레딧 사용량' })).toHaveProp(
    'accessibilityValue',
    { min: 0, max: 100, now: 20, text: '2 크레딧 / 10 크레딧' },
  );
});

test('expires the cached reading on the clock without remounting or fetching', async () => {
  jest.useFakeTimers();
  try {
    const now = Date.parse('2035-06-08T08:00:00Z');
    jest.setSystemTime(now);
    const owner = createProviderUsageOwner('chatgpt');
    const view = await render(
      <ProviderUsageSection
        provider="chatgpt"
        currentOwner={owner}
        snapshot={{
          owner,
          status: 'ready',
          kind: 'chatgpt_windows',
          observedAt: now,
          validUntil: now + 10_000,
          fiveHour: { status: 'not_applicable' },
          weekly: {
            status: 'available',
            usedPercent: 10,
            resetsAt: '2035-06-08T08:00:05Z',
          },
        }}
      />,
    );
    expect(screen.getByText('90% 남음')).toBeVisible();
    expect(screen.queryByTestId('provider-usage-fiveHour')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(5_000);
    });
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('provider-usage-fiveHour')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(5_000);
    });
    expect(screen.getByTestId('provider-usage-fiveHour')).toBeVisible();
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test('groups dashboard links with compact vertical rhythm while preserving 44pt targets', async () => {
  await render(<ProviderUsageSection provider="anthropic-api" />);
  const card = StyleSheet.flatten(
    screen.getByTestId('provider-usage-card').props.style,
  );
  const links = StyleSheet.flatten(
    screen.getByTestId('provider-usage-links').props.style,
  );
  const usageLink = StyleSheet.flatten(
    screen.getByTestId('provider-usage-official').props.style,
  );
  const creditsLink = StyleSheet.flatten(
    screen.getByTestId('provider-usage-official-credits').props.style,
  );
  expect(card.paddingHorizontal).toBe(appSpacing.lg);
  expect(card.paddingTop).toBe(appSpacing.lg);
  expect(card.paddingBottom).toBe(appSpacing.xs);
  expect(links.gap).toBe(appSpacing.none);
  expect(usageLink.minHeight).toBeGreaterThanOrEqual(44);
  expect(creditsLink.minHeight).toBeGreaterThanOrEqual(44);
});
