import { appDataReads } from '../../../conversationTools/appDataReads';
import type { runRagConversationTurn } from '../../service';
import type { BridgeRequestRecord } from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';

export const appleHealthInstructionsPlanId =
  'apple-health-instructions-3928-v1';

/** The synthetic benchmark narrows eligible app-owned declarations once at
 * the runner boundary, before task composition or serialization. The stock
 * graph still decides how to call the canonical parser/search/consent/tool. */
export function healthContextOnlyBenchmarkRunner(
  run: typeof runRagConversationTurn,
): typeof runRagConversationTurn {
  return (options, invocation) => {
    const tools = options.workflow.tools?.filter(
      tool => tool.id === appDataReads.health,
    );
    if (tools?.length !== 1)
      throw new Error(
        'The benchmark did not receive one canonical health-context declaration.',
      );
    return run(
      { ...options, workflow: { ...options.workflow, tools } },
      invocation,
    );
  };
}

const missing = (
  reason:
    | 'no_answer_request'
    | 'not_health_only'
    | 'native_unverified'
    | 'failed_first_answer'
    | 'tool_only_first_answer'
    | 'ambiguous_generation'
    | 'native_tool_mismatch'
    | 'missing_instructions',
) => ({ status: 'unmeasured', reason }) as const;
const finalAnswer = (stage: BridgeRequestRecord['stage']) =>
  stage === 'answer' || stage === 'answer_after_lookup';

/** The app serializes several unrelated calls. Identify the first actual
 * answer's first SDK generation before considering any token values. */
export function findFirstHealthAnswerGeneration(input: {
  readonly bridge: readonly BridgeRequestRecord[];
  readonly generations: readonly HostGeneration[];
}) {
  const request = input.bridge.find(r => finalAnswer(r.stage));
  if (!request) return missing('no_answer_request');
  if (request.tools.length !== 1 || request.tools[0] !== appDataReads.health)
    return missing('not_health_only');
  if (request.outcome === 'tool_calls' || request.calledTools?.length)
    return missing('tool_only_first_answer');
  if (request.outcome !== 'complete' || !request.hasSchema)
    return missing('failed_first_answer');
  if (input.bridge.filter(r => r.requestId === request.requestId).length !== 1)
    return missing('ambiguous_generation');
  const ordered = input.generations
    .filter(g => g.bridgeRequestId === request.requestId)
    .sort((a, b) => a.index - b.index);
  const first = ordered[0];
  if (
    !first ||
    ordered.some(g => !Number.isSafeInteger(g.index) || g.index < 0) ||
    ordered.some((g, i) => i > 0 && g.index === ordered[i - 1]!.index)
  )
    return missing('ambiguous_generation');
  if (first.failure || first.failureCategory || first.endedAt === undefined)
    return missing('failed_first_answer');
  if (first.toolCount !== 1) return missing('native_tool_mismatch');
  return { status: 'selected', request, generation: first } as const;
}

export function firstHealthAnswerInstructions(
  input: Parameters<typeof findFirstHealthAnswerGeneration>[0],
  /** The same generation object passed through checkAppleTurnCounts. */
  verifiedGeneration: HostGeneration | undefined,
) {
  const selected = findFirstHealthAnswerGeneration(input);
  if (selected.status !== 'selected') return selected;
  if (selected.generation !== verifiedGeneration)
    return missing('native_unverified');
  const nativeInstructions = selected.generation.nativeTokens.instructions;
  if (
    nativeInstructions === undefined ||
    !Number.isSafeInteger(nativeInstructions) ||
    nativeInstructions < 1
  )
    return missing('missing_instructions');
  return {
    status: 'measured',
    stage: selected.request.stage as 'answer' | 'answer_after_lookup',
    nativeInstructions,
  } as const;
}

export type HealthInstructionWitness = ReturnType<
  typeof firstHealthAnswerInstructions
>;

/** A cohort may have several runs. Never drop a failed or missing round and
 * compare only the survivors. The signed baseline is always the denominator. */
export function compareHealthInstructions(
  baseline: readonly HealthInstructionWitness[],
  candidate: readonly HealthInstructionWitness[],
) {
  if (
    baseline.length === 0 ||
    candidate.length !== baseline.length ||
    [...baseline, ...candidate].some(x => x.status !== 'measured')
  )
    return { status: 'unmeasured_pair' } as const;
  const values = (samples: readonly HealthInstructionWitness[]) =>
    samples
      .flatMap(x => (x.status === 'measured' ? [x.nativeInstructions] : []))
      .sort((a, b) => a - b);
  const median = (ordered: readonly number[]) => {
    const i = Math.floor(ordered.length / 2);
    return ordered.length % 2
      ? ordered[i]!
      : (ordered[i - 1]! + ordered[i]!) / 2;
  };
  const baselineNativeInstructions = median(values(baseline));
  const candidateNativeInstructions = median(values(candidate));
  const reductionPct =
    (100 * (baselineNativeInstructions - candidateNativeInstructions)) /
    baselineNativeInstructions;
  return {
    status:
      candidateNativeInstructions * 10 <= baselineNativeInstructions * 7
        ? 'meets_threshold'
        : 'below_threshold',
    baselineNativeInstructions,
    candidateNativeInstructions,
    reductionPct,
  } as const;
}

export type HealthInstructionBenchReport = {
  readonly plan: { readonly id: string; readonly sha256: string };
  readonly sourceRevision: string;
  readonly samples: readonly {
    readonly round: number;
    readonly witness: HealthInstructionWitness;
  }[];
};

export function compareHealthInstructionReports(
  baseline: HealthInstructionBenchReport,
  candidate: HealthInstructionBenchReport,
) {
  if (
    baseline.plan.id !== appleHealthInstructionsPlanId ||
    candidate.plan.id !== baseline.plan.id ||
    !/^[a-f0-9]{64}$/.test(baseline.plan.sha256) ||
    baseline.plan.sha256 !== candidate.plan.sha256 ||
    !/^[a-f0-9]{40}$/.test(baseline.sourceRevision) ||
    !/^[a-f0-9]{40}$/.test(candidate.sourceRevision) ||
    baseline.sourceRevision === candidate.sourceRevision ||
    [baseline, candidate].some(r =>
      r.samples.some((s, i) => s.round !== i + 1),
    ) ||
    baseline.samples.some((s, i) => {
      const peer = candidate.samples[i]?.witness;
      return (
        s.witness.status === 'measured' &&
        peer?.status === 'measured' &&
        s.witness.stage !== peer.stage
      );
    })
  )
    return { status: 'unmeasured_pair' } as const;
  return compareHealthInstructions(
    baseline.samples.map(s => s.witness),
    candidate.samples.map(s => s.witness),
  );
}
