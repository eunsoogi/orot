import {
  isExecutionConsentCurrent,
  type ExecutionConsentPort,
} from '@orot/agent-runtime';
import { settingsPermissionWitness } from '../agent/execution/settingsConsentAuthorization';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';

type ReadyModel = Extract<SelectedAiResolution, { status: 'ready' }>;

/** The result of a Start whose model was not resolved, equal for every model.
 * A selection replaced during this Start says nothing about the model that is
 * selected now, so it keeps the general status. */
export function unresolvedModelResult(
  selected: Exclude<SelectedAiResolution, ReadyModel>,
  selectionCurrent?: (() => boolean) | null,
) {
  if (selected.status === 'selection-required')
    return { status: selected.status };
  return {
    status:
      selectionCurrent?.() === false
        ? ('unavailable' as const)
        : ('model-unavailable' as const),
  };
}

/** A long review that stopped before all pages were complete. Only a stop under
 * the same live owner may name the request or its candidates. */
export function stoppedLongReview(denied = false, stopped?: string | false) {
  if (denied) return 'consent-denied' as const;
  return stopped === 'request-failed' || stopped === 'invalid-candidates'
    ? stopped
    : ('unavailable' as const);
}

/** Bind the running review to the model selection that admitted it. Model
 * availability and selection invalidation never imply withdrawal of consent. */
export function createEncounterStartAdmission(
  selected: ReadyModel,
  original: ExecutionConsentPort,
  requireLocalWitness: boolean,
  startSelection?: (() => boolean) | null,
) {
  const witness = selected.onDeviceSelectionWitness;
  let selectionRetired = false;
  const selectionCurrent = () => {
    if (selectionRetired) return false;
    try {
      if (
        (witness?.isCurrent() ??
          (selected.remoteProcessing || !requireLocalWitness)) === true
      )
        return true;
    } catch {
      // A missing or broken witness cannot be reused later in this attempt.
    }
    selectionRetired = true;
    return false;
  };
  let denied = false;
  let withdrawn = false;
  // The request releases its listener with its answer. The search still has to
  // store and show that answer, so it keeps the permission of every request.
  const permissions: (() => boolean)[] = [];
  const consent: ExecutionConsentPort = {
    isAuthorizationCurrent(request) {
      if (!selectionCurrent()) return false;
      const current = isExecutionConsentCurrent(original, request);
      if (!current && selected.remoteProcessing) denied = true;
      return current;
    },
    subscribeAuthorizationInvalidation(request, listener) {
      const stopConsent = original.subscribeAuthorizationInvalidation?.(
        request,
        () => {
          withdrawn = true;
          listener();
        },
      );
      const stopSelection = witness?.subscribe(() => {
        if (!selectionCurrent()) listener();
      });
      return () => {
        stopConsent?.();
        stopSelection?.();
      };
    },
    async authorize(request) {
      const result = await original.authorize(request);
      if (result !== 'authorized' && selected.remoteProcessing) denied = true;
      const permission = settingsPermissionWitness(request);
      if (permission) permissions.push(permission);
      return result;
    },
  };
  return {
    selectionCurrent,
    /** Why the answer of this search must not be used. The invalidation event does
     * not tell a lost permission from a changed selection, so with a changed
     * selection only the permission itself counts. */
    stopped() {
      if (denied) return 'consent-denied' as const;
      const lost = permissions.some(current => !current());
      if (selectionCurrent() && startSelection?.() !== false)
        return lost || withdrawn ? ('consent-denied' as const) : undefined;
      return lost ? ('unavailable' as const) : undefined;
    },
    consent,
  };
}
