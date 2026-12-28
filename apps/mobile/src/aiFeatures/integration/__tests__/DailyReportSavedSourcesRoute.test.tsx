import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { DailyReportRoute } from '../DailyReportRoute';
import type { createDailyReportFeature } from '../dailyReportFeature';

// A displayed report is read as saved: a source lookup that finds a change
// never hides it or brings a stale notice.
test.each([true, false])(
  'keeps the saved report when its display source is %s; unavailable sources never open',
  async hasCitations => {
    const identity = createDailyReportIdentity('2023-11-15', 'Asia/Seoul');
    const lookup = jest.fn().mockResolvedValue({
      status: 'saved',
      runId: 'run',
      revision: 1,
      context: { identity, generationCutoff: '2023-11-15T12:00:00Z' },
      report: {
        generatedAt: '2023-11-15T12:01:00Z',
        observations: [
          {
            text: '합성 기록',
            ...(hasCitations
              ? {
                  sourceReferences: [
                    {
                      source: 'health_observation',
                      recordId: 'synthetic-observation',
                    },
                  ],
                }
              : {}),
          },
        ],
        supportedContext: [],
        followUpQuestions: [],
        coverage: [],
      },
    });
    const feature = {
      lookup,
      preview: jest.fn(async () => ({ status: 'not_today' as const })),
      start: jest.fn(),
      active: jest.fn(() => null),
      retain: jest.fn(() => () => {}),
    } as unknown as ReturnType<typeof createDailyReportFeature>;
    const resolveSources = jest.fn(async () => ({ status: 'stale' as const }));
    const onOpenSource = jest.fn();
    await render(
      <DailyReportRoute
        feature={feature}
        initialIdentity={identity}
        providerSelection={null}
        onBack={jest.fn()}
        onChat={jest.fn()}
        resolveSources={resolveSources}
        onOpenSource={onOpenSource}
      />,
    );
    await fireEvent.press(await screen.findByText('근거 기록 보기'));
    await screen.findByText('합성 기록');
    expect(resolveSources).not.toHaveBeenCalled();
    if (hasCitations) {
      await fireEvent.press(screen.getByText('기록 출처 확인'));
      await waitFor(() =>
        expect(screen.getByText('기록 출처 확인')).toBeEnabled(),
      );
      expect(resolveSources).toHaveBeenCalledTimes(1);
      expect(resolveSources).toHaveBeenCalledWith(
        identity,
        'run',
        1,
        expect.any(AbortSignal),
        'presentation',
      );
    } else {
      expect(screen.queryByText('기록 출처 확인')).toBeNull();
      expect(resolveSources).not.toHaveBeenCalled();
    }
    expect(onOpenSource).not.toHaveBeenCalled();
    // A source lookup failure or a missing legacy witness does not replace the report body.
    expect(screen.getByText('합성 기록')).toBeTruthy();
    expect(screen.getByText('저장된 버전 1')).toBeTruthy();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText('기록이 바뀌어 저장된 보고서를 표시할 수 없어요.'),
    ).toBeNull();
    expect(
      screen.queryByText(
        '기록이 바뀌어 저장된 보고서를 표시할 수 없어요. 오늘을 선택해 다시 요약할 수 있어요.',
      ),
    ).toBeNull();
  },
);
