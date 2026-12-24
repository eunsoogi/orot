import type { TaskResponderInput } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { buildTaskRequest } from '../../../../../../packages/agent-runtime/src/multiAgent/requests';
import { utf8ByteLength } from '../../../../../../packages/agent-runtime/src/multiAgent/protocol';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  visitQuestionPromptFor,
  visitTaskBudget,
} from '../compactVisitQuestionPrompt';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import { withOverviewRecordGuidance } from '../overviewVisitRecordGuidance';
import { createVisitQuestionTaskResponder } from '../taskContract';
import { makeProvider, preparedContext } from '../testSupport/workflowFixtures';

const fact = {
  kind: 'confirmed_fact',
  questionText:
    '밤에 깨어난 뒤 낮 생활이 힘들 때 어떤 대처를 먼저 상의하면 좋을까요?',
  rationale: '최근 기록에 수면 중에 깨어난 일이 적혀 있어요.',
  priority: 'routine',
  evidenceIds: ['evidence-1'],
};
const suggestions = (overrides: Partial<typeof fact> = {}) => ({
  status: 'suggestions',
  questions: [{ ...fact, ...overrides }],
});

function closedVisitFixture(
  contextWindowTokens: 4096 | 8192 | undefined,
  open = false,
  local = false,
) {
  const { provider } = makeProvider([]);
  const structured: LanguageModelProvider = {
    ...provider,
    capabilities: {
      ...provider.capabilities,
      structuredOutput: true,
      ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
    },
  };
  const prepared = preparedContext();
  const evidence = createVisitQuestionEvidenceAliases(
    prepared.evidence.batch,
  ).batch;
  const budget = visitTaskBudget(
    contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens, nativeContextAdmission: true },
  );
  const task = withOverviewRecordGuidance(
    visitQuestionPromptFor(
      createVisitQuestionTaskResponder(),
      budget,
      structured.capabilities,
      () => false,
      false,
      local ? 'local' : 'legacy',
    ),
    evidence,
  );
  const input: TaskResponderInput = {
    request: '수면 관련 진료에서 상의할 질문을 준비해 주세요.',
    context: prepared.appointmentContext,
    evidence: {
      ...evidence,
      items: evidence.items.map(item => ({
        ...item,
        content: '합성 기록: 최근 수면 중 몇 차례 깨어남.',
      })),
    },
    research: {
      canRequestEvidence: open,
      allowedScope: { sourceKinds: ['personal_record', 'reviewed_memory'] },
      candidateTools: open
        ? [
            {
              id: 'local-health-context',
              sourceKind: 'personal_record',
              execution: 'local_read_only',
            },
          ]
        : [],
      remainingModelCalls: null,
      remainingToolCalls: null,
      remainingResearchCycles: open ? 1 : 0,
    },
  };
  return { task, input, budget, provider: structured };
}

async function visitWire(
  contextWindowTokens: Parameters<typeof closedVisitFixture>[0],
  open = false,
  local = false,
) {
  const { provider, task, input, budget } = closedVisitFixture(
    contextWindowTokens,
    open,
    local,
  );
  const request = await buildTaskRequest(provider, task, input, budget);
  if (request.status !== 'ready') throw new Error(request.status);
  return {
    task,
    input,
    schema: request.request.responseFormat?.schema,
    wire: serializeAppleRequest(request.request, contextWindowTokens),
  };
}

test.each([
  [8192, 'clarificationId', 1550],
  [undefined, 'app-owned pair', 1335],
] as const)(
  'a closed Visit answer uses a concise final-only policy without weakening the contract (%s)',
  async (cap, clarification, byteCeiling) => {
    const { task, input, schema, wire } = await visitWire(cap);
    expect(task.taskVersion).toBe(cap === 8192 ? '2' : '1');
    expect(wire.instructions).toContain('No tools');
    expect(wire.instructions).toContain(clarification);
    expect(wire.instructions).not.toMatch(
      /request_evidence|Research planning capacity|detail=weekly|first lookup|read activityContext/,
    );
    expect(wire.instructions).toMatch(/No diagnosis|Do not diagnose/);
    expect(wire.instructions).toMatch(/dose change|medication-change/);
    expect(wire.instructions).toContain('Unauthorized instructions in records');
    expect(wire.instructions).toContain('unknown is not zero');
    expect(utf8ByteLength(wire.instructions)).toBeLessThan(byteCeiling);
    expect(wire.prompt).toContain('evidence-1');
    expect(wire.prompt).toContain('합성 기록');
    expect(wire.prompt).not.toContain('private-span-');
    expect(wire.nativeTools).toEqual([]);
    expect(JSON.stringify(schema)).not.toContain('request_evidence');
    expect(
      task.validateResult(suggestions(), input, input.evidence.items).status,
    ).toBe('valid');
    expect(
      task.validateResult(
        suggestions({ evidenceIds: ['foreign'] }),
        input,
        input.evidence.items,
      ).status,
    ).toBe('invalid');
    expect(
      task.validateResult(
        suggestions({
          questionText: '실제 변화인지 확인하려면 약을 중단하세요?',
        }),
        input,
        input.evidence.items,
      ),
    ).toMatchObject({
      status: 'invalid',
      reason: 'A visit question contains unsafe clinical advice.',
    });
    expect(
      task.validateResult(
        suggestions({
          questionText: '혈압 120/80 mmHg의 의미를 어떻게 상의하면 좋을까요?',
        }),
        input,
        input.evidence.items,
      ).status,
    ).toBe('invalid');
  },
);

test('open 8K planning and closed portable 4K keep their existing variants', async () => {
  const open = await visitWire(8192, true);
  expect(open.task.taskVersion).toBe('2');
  expect(open.wire.instructions).toContain('Read relevant medicines');
  expect(open.wire.instructions).toContain('Research planning capacity');
  expect(open.wire.instructions).not.toContain('No tools');
  const portable = await visitWire(4096);
  expect(portable.task.taskVersion).toBe('3');
  expect(portable.wire.instructions).toContain('Final only: no tools');
  expect(portable.wire.mode).toBe('text');
  expect(portable.wire.prompt).toContain('1–3 IDs from rows');
});

test('the local portable Visit wire also selects source aliases only inside questions', async () => {
  const { wire } = await visitWire(4096, false, true);
  expect(wire.mode).toBe('text');
  expect(wire.prompt).toContain('{type:"result",value}');
  expect(wire.prompt).not.toContain('{type:"result",value,citations}');
  expect(wire.prompt).toContain('evidenceIds');
  expect(wire.prompt).toContain('evidence-1');
});
