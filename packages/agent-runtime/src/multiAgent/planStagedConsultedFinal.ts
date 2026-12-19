import type { LanguageModelRequest } from '@orot/model-runtime';
import { nativeReportContext } from './nativeReportContext';
import type { TaskResponderInput } from './contracts';
import { buildTaskRequest } from './requests';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { canonicalJson } from './protocol';
import {
  adaptStagedConsultedRequest,
  prepareOwnedConsultedInput,
  prepareStagedConsultedInput,
} from './stagedConsultedFinal';
import {
  acceptedInitialConsultedRead,
  beginOwnedConsultedResearch,
  ownedConsultedResearchInProgress,
  permitsOwnedConsultedTool,
} from './ownedInitialConsultedRead';

interface Exposure {
  readonly disclosed: Set<string>;
  readonly omitted: Set<string>;
}
const exposure = new WeakMap<object, Exposure>();

/** Only preflighted local read content may reach the staged scout. This makes
 * an omitted newest optional read provably uninfluential, not only uncited. */
export async function planStagedConsultedFinal<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  input: TaskResponderInput,
  fits: (wire: LanguageModelRequest) => Promise<boolean>,
): Promise<
  { input: TaskResponderInput; wire?: LanguageModelRequest; researched?: true } | undefined
> {
  const contract = context.options.task.stagedConsultedResult;
  const research = input.research;
  if (!contract || !research || context.signal.aborted) return;
  if (!state.toolCalls) {
    // Ranked initial hits are not approved tool results on this explicit report.
    // No provider on this task has received them, so no final scope depends on them.
    const evidence = { items: [], coverage: [], conflicts: [] };
    context.currentEvidence = evidence;
    return { input: { ...input, evidence } };
  }
  const closed: TaskResponderInput = {
    ...input,
    research: {
      ...research,
      canRequestEvidence: false,
      candidateTools: [],
      remainingResearchCycles: 0,
    },
  };
  const sdkReport = nativeReportContext(context.options.provider, context.options.execution);
  const previewWire = async (source: TaskResponderInput, requireFit = true) => {
    const preview = await buildTaskRequest(
      context.options.provider,
      context.options.task,
      source,
      state.budget,
    );
    const wire = preview.status === 'ready' && adaptStagedConsultedRequest(preview.request, source);
    if (wire && ((await fits(wire)) || !requireFit) && !context.signal.aborted) return wire;
  };
  const researching = ownedConsultedResearchInProgress(context);
  if (contract.initialLocalRead && !researching) {
    const initialTool = acceptedInitialConsultedRead(context, state, closed.evidence);
    const prepared = initialTool && prepareOwnedConsultedInput(contract, closed, initialTool);
    if (!prepared) return { input: closed };
    if (prepared === 'insufficient') {
      const evidence =
        research.canRequestEvidence &&
        (await beginOwnedConsultedResearch(context, state, input.evidence));
      if (!evidence) return { input: closed };
      const allowed = new Set(
        context.options.tools
          .filter((tool) => permitsOwnedConsultedTool(context, tool))
          .map((tool) => tool.id),
      );
      return {
        input: {
          ...input,
          evidence,
          research: {
            ...research,
            candidateTools: research.candidateTools.filter((tool) => allowed.has(tool.id)),
          },
        },
        researched: true,
      };
    }
    const wire = await previewWire(prepared.input, !sdkReport);
    return wire ? { input: prepared.input, wire } : undefined;
  }
  let history = exposure.get(context);
  if (!history) {
    history = { disclosed: new Set(), omitted: new Set() };
    exposure.set(context, history);
  }
  // A measured reduction may select the existing optional, undisclosed-read
  // projection. If none fits, let the SDK judge the original checked wire.
  const attempts = sdkReport ? ([false, true, 'sdk'] as const) : ([false, true] as const);
  for (const attempt of attempts) {
    const prepared = prepareStagedConsultedInput(contract, closed, context.nativeToolMessages, {
      ...history,
      omitNewest: attempt === true,
    });
    if (!prepared || context.signal.aborted) continue;
    const wire = await previewWire(prepared.input, attempt !== 'sdk');
    if (!wire) continue;
    const scoped = prepared.input;
    if (prepared.omittedCall) history.omitted.add(prepared.omittedCall);
    for (const item of scoped.evidence.items) history.disclosed.add(canonicalJson(item));
    // All previous app-visible tool sources are still here; only an unobserved
    // optional callback or initial cache hit could have been discarded.
    context.currentEvidence = scoped.evidence;
    return { input: scoped, wire, ...(researching ? { researched: true } : {}) };
  }
}
