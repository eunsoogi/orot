import * as diagnostics from '../../../providers/diagnostics';
import { assertDailyAnalysisContext } from '../dailyReportContextBudget';
import { dailyScopedReadDispatch } from '../dailyReportScopedReadDispatch';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import type { DailyReportNativeDocumentOwner } from '../dailyReportTypes';
import { selectDailyReportFacts } from '../dailyReportModel';
import {
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

test.each(['app_admission', 'provider_context', 'continuation'] as const)(
  'Daily keeps app admission distinct from a provider context failure (%s)',
  async boundary => {
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate').mockResolvedValue({
      ok: false,
      error: {
        code: 'context_limit',
        message: 'synthetic private provider text',
        retryable: false,
      },
    });
    const selected = selectedReportProvider(
      provider,
      boundary !== 'continuation',
    );
    if (selected.status !== 'ready') throw new Error('Expected test provider');
    const log = jest.spyOn(diagnostics, 'providerDiagnostic');
    const authorize = jest.fn(async () => 'authorized' as const);
    const facts = [
      {
        text:
          boundary === 'app_admission'
            ? 'x'.repeat(80_000)
            : 'Synthetic observed fact',
        role: 'evidence' as const,
      },
    ];
    const bounded = {
      ...selected,
      // No SDK count: the app's own estimate admits each request.
      option: {
        ...selected.option,
        contextWindowTokens: 8192,
        nativeContextAdmission: undefined,
      },
    };
    type Dispatch = DailyReportNativeDocumentOwner['dispatch'];
    const dispatch = jest.fn<ReturnType<Dispatch>, Parameters<Dispatch>>(
      async (_request, _signal, reprove) => {
        expect(await reprove()).toBe(true);
        return {
          text: '',
          toolCalls: [
            {
              id: 'synthetic-owned-callback',
              name: 'local-health-context',
              arguments: { index: 0 },
            },
          ],
          finishReason: 'tool_calls',
        };
      },
    );
    const staged = dailyScopedReadDispatch(
      () => true,
      request => assertDailyAnalysisContext(request, bounded),
      dispatch,
    );
    const localDocumentTool =
      boundary === 'continuation'
        ? {
            consulted: () => false,
            close: jest.fn(),
            run: async (
              ...[request, current, signal]: Parameters<
                NonNullable<
                  Parameters<
                    typeof selectDailyReportFacts
                  >[0]['localDocumentTool']
                >['run']
              >
            ) => {
              const first = await staged(request, signal, async () => true);
              const call = first?.toolCalls[0];
              if (!call) throw new Error('Expected a synthetic callback');
              const response = await staged(
                {
                  ...request,
                  messages: [
                    ...request.messages,
                    { role: 'assistant', content: '', toolCalls: [call] },
                    {
                      role: 'tool',
                      toolCallId: call.id,
                      result: { synthetic: 'x'.repeat(80_000) },
                    },
                  ],
                },
                signal,
                async () => true,
              );
              return response ? { response, facts: current } : undefined;
            },
          }
        : undefined;
    try {
      await expect(
        selectDailyReportFacts({
          selected: bounded,
          consent: { authorize },
          localDocumentTool,
          runId: 'synthetic-daily-budget-boundary',
          facts,
          revalidate: async () => true,
          deadlineContext: createDailyReportDeadlineContext(),
          signal: new AbortController().signal,
          timeoutMs: null,
        }),
      ).resolves.toEqual({ status: 'failed', code: 'budget_exceeded' });
      const dispatched = boundary === 'provider_context';
      expect(generate).toHaveBeenCalledTimes(Number(dispatched));
      expect(authorize).toHaveBeenCalledTimes(Number(dispatched));
      expect(dispatch).toHaveBeenCalledTimes(
        Number(boundary === 'continuation'),
      );
      const markers = log.mock.calls.filter(
        args =>
          args[0] === 'daily_report' &&
          (args[2] === 'budget_exceeded' || args[2] === 'budget_exhausted'),
      );
      expect(markers).toEqual([
        [
          'daily_report',
          dispatched ? 'provider_error' : 'preflight_context',
          boundary === 'continuation' ? 'budget_exhausted' : 'budget_exceeded',
        ],
      ]);
      expect(JSON.stringify(log.mock.calls)).not.toContain(
        'synthetic private provider text',
      );
    } finally {
      log.mockRestore();
      generate.mockRestore();
    }
  },
);
