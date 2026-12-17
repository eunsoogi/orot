import type {
  EvidenceItem,
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import {
  createKnownVisitRepeat,
  isLocalVisitPeriod,
  type CurrentVisitRead,
  type OwnedVisitPeriod,
} from './knownVisitRepeat';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import { readVisitPeriodProjection } from './visitPeriodProjection';
import { asQuestionObject } from './questionShape';
import { stableEvidenceReference } from '../../aiFeatures/integration/stableEvidenceReference';
import {
  visitQuestionEvidenceIdentityKey,
  type VisitQuestionEvidenceAliases,
} from './evidenceAliases';

// The exact graph tool list and original alias owner are invocation-local.
const acceptedByToolList = new WeakMap<
  readonly EvidenceSearchTool[],
  {
    readonly accepted: Set<string>;
    readonly confirmed: () => boolean;
    readonly proves: (current: CurrentVisitRead) => OwnedVisitPeriod | false;
  }
>();

/** A current read proof is scoped to this invocation's exact graph tool list. */
export function hasKnownVisitRepeat(tools: readonly EvidenceSearchTool[]) {
  return acceptedByToolList.get(tools)?.confirmed() === true;
}

/** Only the current staged operation can consume this adapter's exact receipt. */
export function provesKnownVisitRead(
  tools: readonly EvidenceSearchTool[],
  current: CurrentVisitRead,
) {
  return acceptedByToolList.get(tools)?.proves(current) ?? false;
}

export function admitDirectVisitToolSeed(
  tools: readonly EvidenceSearchTool[],
  items: EvidenceBatch['items'],
) {
  const accepted = acceptedByToolList.get(tools)?.accepted;
  for (const item of items)
    accepted?.add(visitQuestionEvidenceIdentityKey(item));
}

export function createDirectVisitToolSeed(
  aliases: VisitQuestionEvidenceAliases,
) {
  const accepted = new Set<string>();
  const repeat = createKnownVisitRepeat();
  const alternate = (item: EvidenceItem, batch: EvidenceBatch) => {
    const alias = aliases.aliasOf(item);
    if (!alias || !accepted.has(visitQuestionEvidenceIdentityKey(alias)))
      return;
    const original = aliases.originalOf(alias);
    if (
      !original ||
      stableEvidenceReference(item) !== stableEvidenceReference(original)
    )
      return;
    if (
      batch.items.filter(
        candidate =>
          visitQuestionEvidenceIdentityKey(candidate) ===
          visitQuestionEvidenceIdentityKey(item),
      ).length !== 1
    )
      return;
    const projection = readVisitPeriodProjection(item);
    return readVisitPeriodProjection(original) === 'summary' &&
      (projection === 'daily' || projection === 'weekly') &&
      item.content !== original.content
      ? projection
      : undefined;
  };
  const aliasBatch = (
    batch: EvidenceBatch,
    redacted: boolean,
    periodRead: boolean,
  ) =>
    aliases.aliasBatch(
      batch,
      redacted,
      periodRead ? item => alternate(item, batch) : undefined,
    );
  const exact = (alias: EvidenceItem, result: EvidenceBatch) => {
    if (!accepted.has(visitQuestionEvidenceIdentityKey(alias))) return false;
    const original = aliases.originalOf(alias);
    if (!original) return false;
    const key = visitQuestionEvidenceIdentityKey(original);
    const candidates = result.items.filter(
      current => visitQuestionEvidenceIdentityKey(current) === key,
    );
    const current = candidates[0];
    return (
      candidates.length === 1 &&
      current !== undefined &&
      stableEvidenceReference(current) === stableEvidenceReference(original) &&
      current.content === original.content
    );
  };
  // A raw relative request can advance the wall clock. Only the exact
  // repository-issued fixed period, already matched to the seed, can attest
  // the same current read without pretending the public coverage has dates.
  const ownedPeriod = (
    request: EvidenceSearchRequest,
    result: EvidenceBatch,
  ): OwnedVisitPeriod | undefined => {
    const period = asQuestionObject(request.input.period);
    if (
      period?.mode !== 'relative' ||
      typeof period.days !== 'number' ||
      !Number.isSafeInteger(period.days) ||
      period.days < 1 ||
      !result.items.length
    )
      return;
    const sources: OwnedVisitPeriod['sources'][number][] = [];
    for (const item of result.items) {
      const scope = parseHealthContextScope(item.locator);
      const alias = aliases.aliasOf(item);
      if (
        !scope ||
        !readVisitPeriodProjection(item) ||
        !alias ||
        !exact(alias, result) ||
        scope.window.doseHistory ||
        scope.window.typedHeartRateCategory ||
        scope.window.dataAvailableThrough
      )
        return;
      const { sourceId, sourceRevision, evidenceId, evidenceRevision } = alias;
      const { fromInclusive, toExclusive } = scope.window;
      sources.push({
        sourceId,
        sourceRevision,
        evidenceId,
        evidenceRevision,
        fromInclusive,
        toExclusive,
      });
    }
    return { kind: 'owned_local_period', sources };
  };
  return {
    clearKnownRepeat: repeat.clear,
    attach(tools: readonly EvidenceSearchTool[]) {
      acceptedByToolList.set(tools, {
        accepted,
        confirmed: repeat.confirmed,
        proves: repeat.proves,
      });
      return tools;
    },
    alternate,
    aliasBatch,
    exact,
    wrapPeriod(
      period: EvidenceSearchTool,
      filter: (
        value: EvidenceBatch,
        alreadyRedacted: false,
        periodRead: true,
      ) => EvidenceBatch,
      note?: (item: EvidenceBatch['items'][number]) => void,
    ): EvidenceSearchTool {
      return {
        ...period,
        async search(request: EvidenceSearchRequest) {
          const finish =
            accepted.size && isLocalVisitPeriod(period)
              ? repeat.begin(request)
              : undefined;
          try {
            const value = await period.search(request);
            if ('status' in value) {
              finish?.(undefined, () => false);
              return value;
            }
            const filtered = filter(value, false, true);
            if (finish) {
              const prior = filtered.items.length
                ? undefined
                : aliasBatch(value, false, true);
              const attestedPeriod = prior && ownedPeriod(request, value);
              finish(
                prior,
                item => exact(item, value),
                attestedPeriod
                  ? { batch: filtered, period: attestedPeriod }
                  : undefined,
              );
            }
            // Keep the runtime's existing new-item delta. Positive prior coverage
            // is reported by the owned task proof, never emitted as duplicate rows.
            for (const item of filtered.items) note?.(item);
            return filtered;
          } catch (error) {
            finish?.(undefined, () => false);
            throw error;
          }
        },
      };
    },
  };
}
