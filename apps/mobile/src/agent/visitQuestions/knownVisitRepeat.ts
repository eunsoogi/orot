import type {
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { hasCompleteOverviewVisitCoverage } from './completeOverviewVisitContract';
import { visitQuestionEvidenceIdentityKey } from './evidenceAliases';

export const knownVisitRepeatGuidance =
  'The last protected local period lookup repeated the same current read and confirmed only evidence already provided. This is not an empty record result. Do not repeat that exact read. Use the existing cited evidence for a useful appointment question now; request a different offered in-scope read only when a specific missing fact would materially change the agenda. Preserve partial evidence and all citation and safety checks.';

const knownPeriodId = 'local-health-context';

export function isLocalVisitPeriod(tool: EvidenceSearchTool) {
  return (
    tool.id === knownPeriodId &&
    tool.sourceKind === 'personal_record' &&
    tool.execution === 'local_read_only' &&
    !tool.additionalModelCalls &&
    !tool.prepareAuthorizedSearch
  );
}

/** Typed identity of the just-accepted staged lookup, not a history hint. */
export type CurrentVisitRead = {
  readonly toolId: string;
  readonly operationRunId: string;
  readonly operationKey: string;
  readonly normalizedInput: EvidenceSearchRequest['input'];
  readonly batch: EvidenceBatch;
};

/** Only the original local adapter can attach fixed period provenance; these
 * opaque aliases and bounds never enter model messages or persistence. */
export type OwnedVisitPeriod = {
  readonly kind: 'owned_local_period';
  readonly sources: readonly {
    readonly sourceId: string;
    readonly sourceRevision: string;
    readonly evidenceId: string;
    readonly evidenceRevision: string;
    readonly fromInclusive: string;
    readonly toExclusive: string;
  }[];
};

type OwnedOutcome = {
  readonly batch: EvidenceBatch;
  readonly period: OwnedVisitPeriod;
};
type Witness = {
  readonly key: string;
  readonly operation: string;
  readonly request: EvidenceSearchRequest;
  readonly scopedOutcome?: {
    readonly stamp: string;
    readonly period: OwnedVisitPeriod;
  };
};

function outcomeStamp(
  input: CurrentVisitRead['normalizedInput'],
  batch: EvidenceBatch,
) {
  return stableJson([input, batch]);
}

/** Only the live tool owner may compare these in-memory receipts; nothing in
 * the key becomes tool data, a new permission, or a stored model assertion. */
export function createKnownVisitRepeat() {
  let previous: Witness | undefined;
  let repeated: Witness | undefined;
  let pending: object | undefined;

  function clear() {
    previous = undefined;
    repeated = undefined;
    pending = undefined;
  }

  return {
    clear,
    confirmed: () => repeated !== undefined && !repeated.request.signal.aborted,
    proves(current: CurrentVisitRead): OwnedVisitPeriod | false {
      if (
        current.toolId !== knownPeriodId ||
        !repeated ||
        repeated.request.operationRunId !== current.operationRunId ||
        repeated.operation !== current.operationKey ||
        repeated.request.signal.aborted ||
        repeated.scopedOutcome === undefined
      )
        return false;
      try {
        return repeated.scopedOutcome.stamp ===
          outcomeStamp(current.normalizedInput, current.batch)
          ? repeated.scopedOutcome.period
          : false;
      } catch {
        return false;
      }
    },
    begin(request: EvidenceSearchRequest) {
      if (pending) clear();
      repeated = undefined;
      const exact = {};
      pending = exact;

      return (
        alreadyKnown: EvidenceBatch | undefined,
        known: (item: EvidenceBatch['items'][number]) => boolean,
        owned?: OwnedOutcome,
      ): void => {
        if (pending !== exact) return;
        pending = undefined;
        if (
          !alreadyKnown ||
          request.signal.aborted ||
          !request.operationRunId ||
          !request.operationKey ||
          Object.hasOwn(request.input, 'numeric') ||
          alreadyKnown.conflicts.length ||
          alreadyKnown.coverage.length !== 1 ||
          !alreadyKnown.items.length ||
          !alreadyKnown.items.every(known) ||
          new Set(alreadyKnown.items.map(visitQuestionEvidenceIdentityKey))
            .size !== alreadyKnown.items.length ||
          !hasCompleteOverviewVisitCoverage(alreadyKnown, alreadyKnown)
        ) {
          clear();
          return;
        }
        let key: string;
        let scopedOutcome: Witness['scopedOutcome'];
        try {
          key = stableJson([
            request.operationRunId,
            request.input,
            request.allowedScope,
            request.resultLimit,
            request.maxPayloadBytes,
            request.executionLimits ?? null,
            alreadyKnown.items.map(visitQuestionEvidenceIdentityKey),
            alreadyKnown.coverage,
          ]);
          if (owned && !owned.batch.items.length && owned.period.sources.length)
            scopedOutcome = {
              stamp: outcomeStamp(request.input, owned.batch),
              period: owned.period,
            };
        } catch {
          clear();
          return;
        }
        const current = {
          key,
          operation: request.operationKey,
          request,
          scopedOutcome,
        };
        if (
          previous?.key === key &&
          previous.operation !== current.operation &&
          !previous.request.signal.aborted
        )
          repeated =
            !!previous.scopedOutcome === !!current.scopedOutcome &&
            previous.scopedOutcome?.stamp === current.scopedOutcome?.stamp &&
            stableJson(previous.scopedOutcome?.period) ===
              stableJson(current.scopedOutcome?.period)
              ? current
              : { ...current, scopedOutcome: undefined };
        previous = current;
      };
    },
  };
}
