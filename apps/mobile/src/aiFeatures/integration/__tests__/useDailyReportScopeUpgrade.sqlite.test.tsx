import { agreeOnDisclosureSheet } from '../../../agent/execution/testSupport/consentSheet';
import type { ComponentProps } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import type { DailyReportScopeUpgradeServices } from '../../../agent/execution/dailyReportScopeUpgrade';
import { setupDailyReportScopeUpgradeFixture } from '../../../agent/execution/testSupport/dailyReportScopeUpgradeFixture';
import { t } from '../../../i18n';
import { AppButton } from '../../../layout/AppButton';
import { DailyReportRoute } from '../DailyReportRoute';
import * as today from '../dailyReportTodayIdentity';
import { useDailyReportScopeUpgrade } from '../useDailyReportScopeUpgrade';

const DAY_KEY = '2035-01-01@UTC';

function UpgradeHarness({
  services,
  start,
}: {
  readonly services: DailyReportScopeUpgradeServices;
  readonly start: () => void;
}) {
  const upgrade = useDailyReportScopeUpgrade(DAY_KEY, true, services);
  return (
    <>
      <AppButton
        title="오늘 요약하기"
        onPress={() => {
          upgrade.requestBeforeGenerate(DAY_KEY, start);
        }}
      />
      {upgrade.sheet}
    </>
  );
}

test('hook approve rotates authority, saves v3 rows, starts report, survives AppState, and suppresses re-prompt', async () => {
  await withReopenableDatabase(async ({ database }) => {
    const fixture = await setupDailyReportScopeUpgradeFixture(true);
    const { storage, services, initial } = await fixture.build(database);
    const start = jest.fn();
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const spy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, fn) => {
        listeners.push(fn as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as never;
      });
    try {
      const view = await render(
        <UpgradeHarness services={services} start={start} />,
      );
      fireEvent.press(view.getByText('오늘 요약하기'));
      await waitFor(() =>
        expect(view.getByTestId('inference-disclosure-allow')).toBeTruthy(),
      );
      for (const state of ['inactive', 'background', 'active'] as const)
        await act(async () => listeners.forEach(fn => fn(state)));
      expect(view.getByTestId('inference-disclosure-allow')).toBeTruthy();

      await agreeOnDisclosureSheet();
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(view.queryByTestId('inference-disclosure-allow')).toBeNull();
      const updated = await storage.read('conversation', 'model');
      expect(updated?.identity.authorityGeneration).not.toBe(
        initial.identity.authorityGeneration,
      );
      expect(
        updated?.permissions
          .slice(initial.permissions.length)
          .map(p => p.policyVersion),
      ).toEqual([
        'daily-report-analysis-v3',
        'daily-report-calendar-analysis-v3',
        'daily-report-meals-analysis-v3',
        'daily-report-calendar-meals-analysis-v3',
      ]);

      // Re-tapping after v3 commit starts immediately without showing the sheet.
      fireEvent.press(view.getByText('오늘 요약하기'));
      await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      expect(view.queryByTestId('inference-disclosure-allow')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

test('hook decline keeps v2 grant, starts report once, and suppresses re-prompt', async () => {
  await withReopenableDatabase(async ({ database }) => {
    const fixture = await setupDailyReportScopeUpgradeFixture(false);
    const { storage, services, initial } = await fixture.build(database);
    const start = jest.fn();
    const view = await render(
      <UpgradeHarness services={services} start={start} />,
    );
    fireEvent.press(view.getByText('오늘 요약하기'));
    await waitFor(() =>
      expect(view.getByTestId('inference-disclosure-cancel')).toBeTruthy(),
    );
    fireEvent.press(view.getByTestId('inference-disclosure-cancel'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(await storage.read('conversation', 'model')).toEqual(initial);

    fireEvent.press(view.getByText('오늘 요약하기'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(view.queryByTestId('inference-disclosure-allow')).toBeNull();
  });
});

test.each(['account', 'model', 'revoke'] as const)(
  'hook closes without starting when %s changes while open',
  async change => {
    await withReopenableDatabase(async ({ database }) => {
      const fixture = await setupDailyReportScopeUpgradeFixture(false);
      const { services } = await fixture.build(database);
      const start = jest.fn();
      const view = await render(
        <UpgradeHarness services={services} start={start} />,
      );
      fireEvent.press(view.getByText('오늘 요약하기'));
      await waitFor(() =>
        expect(view.getByTestId('inference-disclosure-allow')).toBeTruthy(),
      );
      await act(async () => {
        if (change === 'account') fixture.setAccount('epoch-2');
        else if (change === 'model') fixture.setModel('gpt-7-other');
        else await fixture.revoke();
      });
      await waitFor(() =>
        expect(view.queryByTestId('inference-disclosure-allow')).toBeNull(),
      );
      expect(start).not.toHaveBeenCalled();
    });
  },
);

test('inline DailyReportRoute prompts once before generate, persists v3, and starts report', async () => {
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  try {
    await withReopenableDatabase(async ({ database }) => {
      const upgrade = await setupDailyReportScopeUpgradeFixture(false);
      const { storage, services, initial } = await upgrade.build(database);
      const start = jest.fn(() => ({
        status: 'started' as const,
        result: new Promise<never>(() => {}),
        cancel: jest.fn(),
      }));
      const feature = {
        active: jest.fn(() => null),
        lookup: jest.fn(async () => ({ status: 'empty' as const })),
        preview: jest.fn(async () => ({ status: 'empty' as const })),
        retain: jest.fn(() => () => {}),
        start,
        pendingRecovery: jest.fn(async () => []),
        resumeRecovery: jest.fn(),
        retainResult: jest.fn(),
      } as unknown as ComponentProps<typeof DailyReportRoute>['feature'];
      const view = await render(
        <DailyReportRoute
          feature={feature}
          initialIdentity={identity}
          providerSelection={null}
          onBack={jest.fn()}
          onChat={jest.fn()}
          inline
          scopeUpgradeEnabled
          scopeUpgradeServices={services}
        />,
      );
      fireEvent.press(await view.findByText(t('dailyReport.generate')));
      await waitFor(() =>
        expect(view.getByTestId('inference-disclosure-allow')).toBeTruthy(),
      );
      expect(start).not.toHaveBeenCalled();
      await agreeOnDisclosureSheet();
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      expect(
        (await storage.read('conversation', 'model'))?.permissions.length,
      ).toBeGreaterThan(initial.permissions.length);
    });
  } finally {
    clock.mockRestore();
  }
});
