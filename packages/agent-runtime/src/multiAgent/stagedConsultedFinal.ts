import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceReference,
  TaskResponderInput,
} from './contracts';
import { referencesFromBatch } from './evidence';
import { nativeToolMessagesForRequest, type NativeToolMessages } from './nativeToolMessages';
import { canonicalJson } from './protocol';

export interface StagedConsultedResult {
  /** This app proof must attest the exact current protected source, not a model-provided ID. */
  ownsSource(item: EvidenceItem, tool: string): boolean;
  /** Only the authority for this live, explicit report may omit a never-disclosed optional read. */
  mayOmitOptionalRead?(input: TaskResponderInput, tool: string): boolean;
  /** A fresh app-owned report may close after one completed local read only
   * when its protected, fully qualified facts support a bounded result. */
  provesFinalAfterRead?(tool: string, evidence: EvidenceBatch): boolean;
  /** A host-authorized first read, never copied from the request or model. */
  readonly initialLocalRead?: { readonly toolId: string; readonly input: JsonObject };
  /** Only the closed final request and its one checked repair use this codec. */
  adapt(
    request: LanguageModelRequest,
    input: TaskResponderInput,
    repair: boolean,
    omittedOptionalRead: boolean,
  ):
    | {
        request: LanguageModelRequest;
        decode(value: unknown): JsonObject | undefined;
      }
    | undefined;
}

interface FinalSources {
  readonly contract: StagedConsultedResult;
  readonly references: readonly EvidenceReference[];
  readonly omittedOptionalRead: boolean;
  decode?: (value: unknown) => JsonObject | undefined;
}

const qualified = new WeakMap<TaskResponderInput, FinalSources>();
const attached = new WeakMap<object, readonly EvidenceReference[]>();

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Rebuild only from exact pairs the shared runtime accepted. Initial ranked
 * hits and historical inputs are deliberately outside this final projection. */
export function prepareStagedConsultedInput(
  contract: StagedConsultedResult,
  input: TaskResponderInput,
  native: NativeToolMessages | undefined,
  options: {
    readonly omitted: ReadonlySet<string>;
    readonly disclosed: ReadonlySet<string>;
    readonly omitNewest: boolean;
  },
): { input: TaskResponderInput; omittedCall?: string } | undefined {
  if (input.evidence.conflicts.length || input.resultPartition) return;
  const history = nativeToolMessagesForRequest(native);
  if (!history.length || history.length % 2) return;
  const selected: EvidenceItem[] = [];
  let omittedCall: string | undefined;
  const seen = new Set<string>();
  const currentCoverage = new Set(input.evidence.coverage.map(canonicalJson));
  const coveredByAcceptedReads = new Set<string>();
  for (let index = 0; index < history.length; index += 2) {
    const call = history[index];
    const callback = history[index + 1];
    if (
      call?.role !== 'assistant' ||
      call.toolCalls?.length !== 1 ||
      callback?.role !== 'tool' ||
      call.toolCalls[0]!.id !== callback.toolCallId
    )
      return;
    if (options.omitted.has(callback.toolCallId)) continue;
    if (
      !object(callback.result) ||
      callback.result.contentLocation !== 'current_task_messages' ||
      !Array.isArray(callback.result.evidenceIds) ||
      !Array.isArray(callback.result.coverage) ||
      !callback.result.coverage.length ||
      !callback.result.coverage.every((item) => currentCoverage.has(canonicalJson(item))) ||
      !Array.isArray(callback.result.conflicts) ||
      callback.result.conflicts.length
    )
      return;
    const pairItems: EvidenceItem[] = [];
    for (const id of callback.result.evidenceIds) {
      if (typeof id !== 'string' || seen.has(id)) return;
      const matches = input.evidence.items.filter((item) => item.evidenceId === id);
      const item = matches[0];
      if (
        matches.length !== 1 ||
        !item ||
        item.sourceKind !== 'personal_record' ||
        !contract.ownsSource(item, call.toolCalls[0]!.name)
      )
        return;
      pairItems.push(item);
      seen.add(id);
    }
    if (options.omitNewest && index === history.length - 2) {
      if (
        !pairItems.length ||
        !contract.mayOmitOptionalRead?.(input, call.toolCalls[0]!.name) ||
        pairItems.some((item) => options.disclosed.has(canonicalJson(item)))
      )
        return;
      omittedCall = callback.toolCallId;
      continue;
    }
    selected.push(...pairItems);
    for (const coverage of callback.result.coverage)
      coveredByAcceptedReads.add(canonicalJson(coverage));
  }
  const disclosedCoverage = input.evidence.coverage.filter((coverage) =>
    coveredByAcceptedReads.has(canonicalJson(coverage)),
  );
  // A ranked hit outside the final writer must not contribute a coverage count.
  // Reject, rather than erase, any known limitation not in those exact receipts.
  const unknownCoverage = input.evidence.coverage.some(
    (coverage) =>
      !coveredByAcceptedReads.has(canonicalJson(coverage)) &&
      (coverage.truncated || coverage.gaps.length),
  );
  if (!selected.length || unknownCoverage) return;
  const scoped = {
    ...input,
    evidence: { ...input.evidence, items: selected, coverage: disclosedCoverage },
  };
  qualifyConsultedInput(contract, scoped, Boolean(omittedCall || options.omitted.size));
  return { input: scoped, ...(omittedCall ? { omittedCall } : {}) };
}

/** Register the exact accepted local read in the same writer and source
 * projection, without manufacturing a native ToolMessage. */
export function prepareOwnedConsultedInput(
  contract: StagedConsultedResult,
  input: TaskResponderInput,
  tool: string,
) {
  try {
    if (
      input.resultPartition ||
      !input.evidence.items.every((item) => contract.ownsSource(item, tool))
    )
      return;
    if (!input.evidence.items.length) return 'insufficient' as const;
    const proof = contract.provesFinalAfterRead?.(tool, input.evidence);
    if (proof === false) return 'insufficient' as const;
    if (proof !== true) return;
  } catch {
    return;
  }
  qualifyConsultedInput(contract, input, false);
  return { input, omittedCall: undefined };
}

function qualifyConsultedInput(
  contract: StagedConsultedResult,
  input: TaskResponderInput,
  omittedOptionalRead: boolean,
) {
  qualified.set(input, {
    contract,
    references: Object.freeze(referencesFromBatch(input.evidence)),
    omittedOptionalRead,
  });
}

/** Discovers the codec from the same qualified input in both the initial final
 * and correction. The ephemeral proof is not inferred from a copied research bit. */
export function adaptStagedConsultedRequest(
  request: LanguageModelRequest,
  input: TaskResponderInput,
  repair = false,
): LanguageModelRequest | undefined {
  const proof = qualified.get(input);
  if (!proof) return request;
  if (request.tools?.length || request.toolChoice || input.research?.canRequestEvidence !== false)
    return;
  try {
    const adapted = proof.contract.adapt(request, input, repair, proof.omittedOptionalRead);
    if (!adapted || adapted.request.tools?.length || adapted.request.toolChoice) return;
    proof.decode = adapted.decode;
    return adapted.request;
  } catch {
    // An unrepresentable change cannot fall back to an unproved final request.
  }
}

export function hasStagedConsultedProof(input: TaskResponderInput): boolean {
  return qualified.has(input);
}

export function stagedConsultedDecoder(
  input: TaskResponderInput,
): ((raw: unknown) => unknown) | undefined {
  const proof = qualified.get(input);
  if (!proof) return;
  return (raw) => {
    if (
      !object(raw) ||
      raw.type !== 'result' ||
      !Object.hasOwn(raw, 'value') ||
      Object.keys(raw).length !== 2
    )
      return;
    const decoded = proof.decode?.(raw.value);
    if (!decoded) return;
    return {
      type: 'result',
      value: decoded,
      citations: decoded.answerKind === 'grounded' ? proof.references : [],
    };
  };
}

/** Leave no serializable trust marker. The app receives an in-process witness
 * only after the old reference binder and result/coverage checks succeeded. */
export function attachStagedConsultedSources(
  input: TaskResponderInput,
  value: unknown,
  citations: readonly EvidenceReference[],
): void {
  const proof = qualified.get(input);
  if (
    proof &&
    value &&
    typeof value === 'object' &&
    citations.length &&
    canonicalJson(citations) === canonicalJson(proof.references)
  )
    attached.set(value, proof.references);
}

export function readStagedConsultedSources(
  value: unknown,
): readonly EvidenceReference[] | undefined {
  return value && typeof value === 'object' ? attached.get(value) : undefined;
}
