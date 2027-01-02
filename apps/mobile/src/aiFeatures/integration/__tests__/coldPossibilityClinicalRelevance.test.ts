import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';
import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import {
  answer,
  input,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { possibilityAdministrativeCitation } from '../../../ragConversation/possibilityClinicalRelevance';
import { restoreScopedConversationTask } from '../../../ragConversation/scopedConversationTask';
import { continuationInput } from '../../../storage/conversationWorkflowContinuationIdentity';
import { captureColdRagConversationState } from '../coldRagConversationState';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';
import {
  coldRagFactoryFixture,
  emptyLegacyColdCompletion,
} from '../testSupport/coldRagFactoryFixture';

test.each(['legacy', '79:75:100010'] as const)(
  'cold factory rebinds a protected Possibility to the exact typed original records without dispatch: %s',
  async taskVersion => {
    const window = {
      fromInclusive: '2026-10-01T00:00:00Z',
      toExclusive: '2026-10-02T00:00:00Z',
      timeZone: 'UTC',
    };
    const report: HealthContextReport = {
      window,
      days: healthContextDays(window),
      quantities: [],
      medications: [
        {
          identity: 'synthetic-private-medication',
          name: '합성 약',
          source: 'healthkit_registration',
          scheduleRegistered: true,
          taken: 0,
          skipped: 0,
          otherDoseRecords: 0,
          daysWithDoseRecords: 0,
        },
      ],
      sleep: [],
      symptoms: {
        entryCount: 1,
        recordedDays: 1,
        latest: [
          {
            effectiveAt: '2026-10-01T08:00:00Z',
            description: '합성 증상이 있었어요.',
          },
        ],
      },
      limitations: [],
      mutationGeneration: 0,
      deletionGeneration: 0,
    };
    const read = jest.fn(async () => report);
    const f = await coldRagFactoryFixture(undefined, data => {
      Object.assign(data, { readHealthContext: read });
    });
    const [administrative, symptom] = (
      ['medications', 'symptoms'] as const
    ).map(topic =>
      registerHealthContextEvidence({
        registry: f.registry,
        read,
        scope: { kind: 'health_context_period', version: 1, topic, window },
        report,
      }),
    );
    const task =
      taskVersion === 'legacy'
        ? f.options.task
        : restoreScopedConversationTask(taskVersion);
    if (!task) throw Error('Expected an exact saved task version.');
    const options = {
      ...f.options,
      task,
      request: input.request,
      context: input.context!,
    };
    f.descriptor.request = options.request;
    f.descriptor.exactInput = continuationInput(options);
    f.descriptor.reconstruction = {
      ...(await captureColdRagConversationState({
        registry: f.registry,
        tracker: f.tracker,
        external: f.external,
        sessionId: 'session',
        operationRunId: 'run',
        knownCallIds: [],
        batches: [options.initialEvidence],
        options,
        signal: f.controller.signal,
      })),
      completion: emptyLegacyColdCompletion,
    };
    const restored = await restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    expect(restored.registry).not.toBe(f.registry);
    expect(restored.registry.resolve(administrative!)).toMatchObject({
      locator: { kind: 'health_context_period', topic: 'medications' },
    });
    expect(restored.options.task.taskVersion).toBe(task.taskVersion);
    expect(restored.options.task.systemPrompt).toBe(task.systemPrompt);
    expect(continuationInput(restored.options)).toBe(f.descriptor.exactInput);
    const validationInput = {
      ...input,
      evidence: { ...input.evidence, items: [administrative!, symptom!] },
    };
    const value = { answerKind: 'grounded', answer };
    expect(
      restored.options.task.validateResult(value, validationInput, [
        administrative!,
        symptom!,
      ]),
    ).toEqual({
      status: 'needs_clarification',
      message: possibilityAdministrativeCitation,
    });
    expect(
      restored.options.task.validateResult(value, validationInput, [symptom!]),
    ).toMatchObject({
      status: 'valid',
      value: {
        answer: expect.stringContaining(
          '사용자가 기록한 증상: “합성 증상이 있었어요.”',
        ),
      },
    });
    f.dependencies.selectedAi.mockResolvedValue({
      ...f.selected,
      recipient: 'foreign-synthetic-recipient',
    });
    await expect(
      restored.validateSelection(f.controller.signal),
    ).rejects.toThrow('Cold selection or original sources changed.');
    expect(f.search).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
  },
);
