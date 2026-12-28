import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { checkDailyReportScopeUpgrade } from '../dailyReportScopeUpgrade';
import { readSavedMealRecordSettings } from '../savedMealRecordSettings';
import { disclosureFor } from '../modelSettingsDisclosure';
import { alreadyApprovedModelSettings } from '../alreadyApprovedModelSettings';
import { useDailyReportScopeUpgrade } from '../../../aiFeatures/integration/useDailyReportScopeUpgrade';
import { AppButton } from '../../../layout/AppButton';
import { t } from '../../../i18n';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../../../providers/openAiResponses/openAiResponsesIdentity';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { setupDailyReportScopeUpgradeFixture } from '../testSupport/dailyReportScopeUpgradeFixture';

test('AC3, AC7 & AC12: approving appends v3 rows after unchanged earlier rows and turning meals off removes all meal rows including v3', async () => {
  await withReopenableDatabase(async ({ database }) => {
    const fixture = await setupDailyReportScopeUpgradeFixture(true);
    const { storage, services, initial } = await fixture.build(database);
    const check = await checkDailyReportScopeUpgrade(
      new AbortController().signal,
      services,
    );
    expect(check.status).toBe('prompt');
    if (check.status !== 'prompt') throw new Error('Expected prompt');
    expect(check.summary.title).toBe('하루 요약에 쓰는 자료 추가 동의');
    expect(check.summary.information).toBe(
      '하루 요약을 만들 때 가져온 진료 문서의 제목, 날짜, 본문에서 읽은 텍스트도 OpenAI API의 GPT-6-Luna로 전송합니다. 그날 기록과 연결된 검토한 기억, 저장한 AI 요약, 저장한 대화 답변, 저장한 조사 결과는 내용 없이 연결 여부와 시각만 전송합니다.',
    );
    expect(check.summary.notice).toBe(
      '동의하지 않아도 하루 요약은 지금 범위로 만들어요. 나중에 모델 설정에서 동의할 수 있어요.',
    );
    expect(check.summary.approveLabel).toBe('동의하고 요약하기');
    expect(check.summary.cancelLabel).toBe('동의 없이 요약하기');

    expect(await check.approve(() => true)).toBe(true);
    const updated = await storage.read('conversation', 'model');
    expect(updated?.permissions.slice(0, initial.permissions.length)).toEqual(
      initial.permissions,
    );
    const appended = updated!.permissions.slice(initial.permissions.length);
    expect(appended.map(p => p.policyVersion)).toEqual([
      'daily-report-analysis-v3',
      'daily-report-calendar-analysis-v3',
      'daily-report-meals-analysis-v3',
      'daily-report-calendar-meals-analysis-v3',
    ]);
    expect(
      await checkDailyReportScopeUpgrade(
        new AbortController().signal,
        services,
      ),
    ).toEqual({ status: 'proceed' });

    const mealSettings = await readSavedMealRecordSettings(
      new AbortController().signal,
      services,
    );
    expect(mealSettings?.enabled).toBe(true);
    expect(await mealSettings!.write(false, () => true)).toBe(true);
    const afterOff = await storage.read('conversation', 'model');
    expect(
      afterOff?.permissions.some(p =>
        p.dataCategories.includes('meal_records'),
      ),
    ).toBe(false);
  });
});

test('AC3, AC7, AC9 & AC12: declining leaves grant unchanged, suppresses later prompts, and model settings still offers the wider consent', async () => {
  await withReopenableDatabase(async ({ database }) => {
    const fixture = await setupDailyReportScopeUpgradeFixture(false);
    const { storage, services, initial } = await fixture.build(database);
    const check = await checkDailyReportScopeUpgrade(
      new AbortController().signal,
      services,
    );
    if (check.status !== 'prompt') throw new Error('Expected prompt');
    expect(await check.decline(() => true)).toBe(true);
    expect(await storage.read('conversation', 'model')).toEqual(initial);
    expect(
      await checkDailyReportScopeUpgrade(
        new AbortController().signal,
        services,
      ),
    ).toEqual({ status: 'proceed' });

    const option = {
      provider: { id: OPENAI_RESPONSES_PROVIDER_ID },
      modelId: 'gpt-6-luna',
      displayName: 'GPT-6-Luna',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    } as unknown as ProviderSelectionOption;
    expect(
      await alreadyApprovedModelSettings({
        services: services.read,
        slot: 'conversation',
        option,
        signal: new AbortController().signal,
        isCurrent: () => true,
      }),
    ).toBe(false);
    const summary = disclosureFor(
      'conversation',
      option,
      undefined,
      undefined,
      false,
    );
    expect(summary?.information).toContain(
      t('modelSettings.consentDailySummaryData', {
        recipient: 'OpenAI API',
        model: 'GPT-6-Luna',
      }),
    );
  });
});

test('AC3: dismissing without an answer records nothing and does not start; date/model change while open blocks start', async () => {
  await withReopenableDatabase(async ({ database }) => {
    const fixture = await setupDailyReportScopeUpgradeFixture(false);
    const { services } = await fixture.build(database);
    const start = jest.fn();
    function Harness({
      dayKey,
      enabled = true,
    }: {
      dayKey: string;
      enabled?: boolean;
    }) {
      const upgrade = useDailyReportScopeUpgrade(dayKey, enabled, services);
      return (
        <>
          <AppButton
            title="오늘 요약하기"
            onPress={() => {
              upgrade.requestBeforeGenerate(dayKey, start);
            }}
          />
          {upgrade.sheet}
        </>
      );
    }
    const screen = await render(<Harness dayKey="2035-01-01@UTC" />);
    fireEvent.press(screen.getByText('오늘 요약하기'));
    await waitFor(() =>
      expect(screen.getByText('하루 요약에 쓰는 자료 추가 동의')).toBeTruthy(),
    );
    fireEvent(screen.getByTestId('inference-disclosure-modal'), 'requestClose');
    await waitFor(() =>
      expect(screen.queryByText('하루 요약에 쓰는 자료 추가 동의')).toBeNull(),
    );
    expect(start).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('오늘 요약하기'));
    await waitFor(() =>
      expect(screen.getByText('하루 요약에 쓰는 자료 추가 동의')).toBeTruthy(),
    );
    await screen.rerender(<Harness dayKey="2035-01-02@UTC" />);
    await waitFor(() =>
      expect(screen.queryByText('하루 요약에 쓰는 자료 추가 동의')).toBeNull(),
    );
    expect(start).not.toHaveBeenCalled();

    await screen.rerender(<Harness dayKey="2035-01-02@UTC" enabled={false} />);
    fireEvent.press(screen.getByText('오늘 요약하기'));
    expect(start).toHaveBeenCalledTimes(1);
  });
});
