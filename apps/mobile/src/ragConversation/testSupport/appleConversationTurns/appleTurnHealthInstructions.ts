import { appDataReads } from '../../../conversationTools/appDataReads';
import type { runRagConversationTurn } from '../../service';
import type { BridgeRequestRecord } from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';
import type { AppleTurnOutcome } from './appleTurnRun';
import { isBenchAnswerKind } from './appleTurnAnswerWitness';
import { verifyHealthAnswerGenerations } from './appleTurnHealthGenerations';

export const appleHealthInstructionsPlanId =
  'apple-health-instructions-3928-v1';
export const appleHealthInstructionsRounds = 3;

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
      {
        ...options,
        workflow: {
          ...options.workflow,
          tools,
          // The paired singleton cohort includes neither actions nor the
          // declarations for unavailable stock tools (newer app versions).
          actions: [],
          declaredResultTools: [],
          toolOrder: [appDataReads.health],
        },
      },
      invocation,
    );
  };
}

const missing = (
  reason:
    | 'no_answer_request'
    | 'app_not_accepted'
    | 'ambiguous_answer_request'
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
  const answers = input.bridge.filter(r => finalAnswer(r.stage));
  const request = answers[0];
  if (!request) return missing('no_answer_request');
  // A canonical lookup can continue the same answer. No later, retried
  // or unclassified request may replace its first measured instruction input.
  if (
    input.bridge.slice(input.bridge.indexOf(request)).length !==
      answers.length ||
    input.bridge.some(r => r.stage === 'other') ||
    answers
      .slice(1)
      .some(
        r =>
          r.stage !== 'answer_after_lookup' ||
          !r.hasSchema ||
          r.tools.length > 1 ||
          r.tools.some(name => name !== appDataReads.health),
      )
  )
    return missing('ambiguous_answer_request');
  if (request.tools.length !== 1 || request.tools[0] !== appDataReads.health)
    return missing('not_health_only');
  if (
    answers.length === 1 &&
    (request.outcome === 'tool_calls' || request.calledTools?.length)
  )
    return missing('tool_only_first_answer');
  if (
    !request.hasSchema ||
    (request.outcome !== 'complete' && request.outcome !== 'tool_calls')
  )
    return missing('failed_first_answer');
  if (
    answers.some((r, i) =>
      i === answers.length - 1
        ? r.outcome !== 'complete' || Boolean(r.calledTools?.length)
        : r.outcome !== 'tool_calls' ||
          r.tools.length !== 1 ||
          !r.calledTools?.length ||
          r.calledTools.some(name => name !== appDataReads.health),
    )
  )
    return missing('ambiguous_answer_request');
  const verified = verifyHealthAnswerGenerations(input, answers);
  return verified.status === 'selected' ? { ...verified, request } : verified;
}

export function firstHealthAnswerInstructions(
  input: Parameters<typeof findFirstHealthAnswerGeneration>[0],
  /** The same generation object passed through checkAppleTurnCounts. */
  verifiedGeneration: HostGeneration | undefined,
  outcome: Pick<AppleTurnOutcome, 'status' | 'validatedAnswerKind'>,
) {
  const { validatedAnswerKind } = outcome;
  if (outcome.status !== 'answer' || !isBenchAnswerKind(validatedAnswerKind))
    return missing('app_not_accepted');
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
    answerKind: validatedAnswerKind,
  } as const;
}

export type HealthInstructionWitness = ReturnType<
  typeof firstHealthAnswerInstructions
>;

/** A cohort may have several runs. Never drop a failed or missing round and
 * compare only the survivors. The signed baseline is always the denominator. */
function compareHealthInstructions(
  baseline: readonly HealthInstructionWitness[],
  candidate: readonly HealthInstructionWitness[],
) {
  if (
    baseline.length === 0 ||
    candidate.length !== baseline.length ||
    [...baseline, ...candidate].some(
      x =>
        x.status !== 'measured' ||
        !isBenchAnswerKind(x.answerKind) ||
        !Number.isSafeInteger(x.nativeInstructions) ||
        x.nativeInstructions < 1,
    )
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
  readonly plan: {
    readonly id: string;
    readonly sha256: string;
    readonly rounds: number;
  };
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
    // Equal prefixes do not prove completion of the approved paired cohort.
    [baseline, candidate].some(
      report =>
        report.plan.rounds !== appleHealthInstructionsRounds ||
        report.samples.length !== appleHealthInstructionsRounds,
    ) ||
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
        (s.witness.stage !== peer.stage ||
          s.witness.answerKind !== peer.answerKind)
      );
    })
  )
    return { status: 'unmeasured_pair' } as const;
  return compareHealthInstructions(
    baseline.samples.map(s => s.witness),
    candidate.samples.map(s => s.witness),
  );
}
