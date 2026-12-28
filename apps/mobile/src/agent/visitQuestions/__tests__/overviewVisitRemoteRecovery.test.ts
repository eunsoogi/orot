import type {
  ConversationToolEvent,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { createOverviewVisitRecovery } from '../overviewVisitRecovery';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';
import type { visitQuestionPromptFor } from '../compactVisitQuestionPrompt';

test.each(['authorized', 'declined'] as const)(
  'Direct Overview remote retains stock consent and tool flow: %s',
  async mode => {
    const prepared = preparedContext();
    const { provider, requests } = makeProvider(
      successfulOutputs(
        prepared.initialEvidence,
        prepared.supplementalEvidence,
      ),
    );
    const { selection, option } = selectedOption(provider);
    const confirmConsent = jest.fn(
      async (_request: OutboundProcessingRequest) => mode === 'authorized',
    );
    const adapter = {
      id: 'local-health-context',
      sourceKind: 'personal_record' as const,
      execution: 'local_read_only' as const,
      description: 'synthetic',
      inputSchema: {},
      parseInput: (value: unknown) => value,
      search: jest.fn(async () => ({
        items: [],
        coverage: [],
        conflicts: [],
      })),
    } as unknown as NonNullable<typeof prepared.overviewHealthContextTool>;
    const result = await runVisitQuestionWorkflow({
      prepared: { ...prepared, overviewHealthContextTool: adapter },
      selection,
      providerOptions: [option],
      recipient: 'synthetic-selected-account',
      confirmConsent,
      directOverview: true,
    });
    // Initial evidence is already present, so direct prefetch is skipped;
    // consent still runs before any outbound request.
    expect(adapter.search).not.toHaveBeenCalled();
    if (mode === 'authorized') {
      expect(result.status).toBe('ready');
      if (result.status !== 'ready') throw new Error(result.status);
      expect(result.questions[0]?.citations).toEqual([
        prepared.supplementalEvidence,
      ]);
      expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(2);
      expect(confirmConsent).toHaveBeenCalledTimes(2);
      expect(
        new Set(
          confirmConsent.mock.calls.map(([request]) =>
            JSON.stringify(request.payload),
          ),
        ).size,
      ).toBe(2);
      expect(JSON.stringify(requests)).not.toContain('private-source-');
    } else {
      expect(result.status).toBe('consent_required');
      expect(confirmConsent).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(0);
      expect(prepared.searchEvidence).not.toHaveBeenCalled();
    }
  },
);

test.each([false, true])(
  'Direct Overview empty mapping preserves stock failed-read distinction: %s',
  failed => {
    const recovery = createOverviewVisitRecovery({ directOverview: true });
    const value = {
      status: 'needs_clarification',
      message: '합성 질문',
    } as const;
    const valid = { status: 'valid', value } as const;
    const task = recovery.task({
      validateResult: () => valid,
    } as unknown as ReturnType<typeof visitQuestionPromptFor>);
    const input = {
      evidence: {
        items: [],
        conflicts: [],
        coverage: [
          {
            sourceKind: 'personal_record',
            returnedCount: 0,
            gaps: [],
            truncated: false,
          },
        ],
      },
    } as unknown as Parameters<typeof task.validateResult>[1];
    expect(task.requiredToolEvidenceKinds).toBeUndefined();
    expect(task.validateResult(value, input)).toBe(valid);
    const observe = recovery.observe(jest.fn());
    const rankedEmpty: ConversationToolEvent = {
      version: 1,
      operationRunId: 'synthetic-owner',
      callId: 'synthetic-read',
      order: 0,
      toolName: 'local-personal-records',
      status: 'completed',
      inputSummary: { sourceKind: 'personal_record' },
      sources: [],
      resultSummary: { referenceCount: 0 },
    };
    observe(failed ? { ...rankedEmpty, status: 'failed' } : rankedEmpty);
    if (failed) {
      expect(recovery.empty(value)).toMatchObject({
        status: 'unavailable',
        recordsUnread: true,
      });
    } else
      expect(recovery.empty(value)).toMatchObject({ status: 'no_evidence' });
  },
);
