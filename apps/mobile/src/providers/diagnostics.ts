import { workflowClarificationDiagnostic } from './workflowClarificationDiagnostic';
import { workflowBudgetDiagnostic } from './workflowBudgetDiagnostic';
import { workflowUnavailableDiagnostic } from './workflowUnavailableDiagnostic';
import { invalidOutputDiagnostic } from './invalidOutputDiagnostic';
import { staleEvidenceDiagnostic } from './staleEvidenceDiagnostic';
import { NativeModules } from 'react-native';

import type { Feature, Stage, Outcome } from './diagnosticTypes';

type ProviderDiagnosticsBridge = {
  readonly enabled?: boolean;
  readonly historyValidationCostEnabled?: boolean;
  readonly derivedHeartRateShapeEnabled?: boolean;
  readonly conversationKeyboardEnabled?: boolean;
  readonly healthSyncPhaseTimingEnabled?: boolean;
  report(feature: string, stage: string, outcome: string): void;
  reportPromptCache?(read: number | null, creation: number | null): void;
  reportRecentAttempt?(
    stage: string,
    outcome: string,
    attempt: number,
    monotonicMs: number,
  ): void;
  readProcessWitness?(): Promise<unknown>;
  /** Resolves once the first At a Glance frame is on the screen. Only a build
   * that keeps the record of the latest starts has it. */
  awaitFirstDisplay?(): Promise<unknown>;
  /** Resolves when native retires the startup window's observation. */
  awaitColdOverviewEnd?(): Promise<unknown>;
};

type ScopedOptIn =
  | 'enabled'
  | 'historyValidationCostEnabled'
  | 'derivedHeartRateShapeEnabled'
  | 'conversationKeyboardEnabled'
  | 'healthSyncPhaseTimingEnabled'
  | 'coldOverview';

function readBridge(): ProviderDiagnosticsBridge | undefined {
  try {
    return NativeModules.OrotProviderDiagnostics as
      ProviderDiagnosticsBridge | undefined;
  } catch {
    return undefined;
  }
}

/** Keep the existing launch opt-ins separate; keyboard and sync timing are native independent scopes.
 * The startup trace needs no switch: every build that keeps the record receives it. */
export function readProviderDiagnosticsBridge(
  scope: ScopedOptIn = 'enabled',
): ProviderDiagnosticsBridge | undefined {
  try {
    const bridge = readBridge();
    if (!bridge) return;
    if (scope === 'coldOverview')
      return typeof bridge.report === 'function' &&
        typeof bridge.awaitFirstDisplay === 'function'
        ? bridge
        : undefined;
    return bridge[scope] === true ? bridge : undefined;
  } catch {
    return undefined;
  }
}

/** Legacy forwarding remains native-authoritative: native requires a process diagnostic witness and closed tokens. */
export function providerDiagnostic(
  feature: Feature,
  stage: Stage,
  outcome: Outcome,
) {
  readBridge()?.report(feature, stage, outcome);
}

type VoiceCaptionOutcome = {
  bridge_packet: 'unavailable' | 'authorized' | 'authority_lost';
  sidecar: 'committed' | 'authority_lost' | 'failed';
};

/** Only the existing voice caption tokens share legacy native-authoritative forwarding. */
export function traceVoiceCaptionClose<S extends keyof VoiceCaptionOutcome>(
  stage: S,
  outcome: VoiceCaptionOutcome[S],
) {
  try {
    readBridge()?.report('voice_caption', stage, outcome);
  } catch {
    // Observability must not change graceful close or protected storage results.
  }
}

/** Exception classes are closed codes; messages and stacks can contain private task content. */
export function reportProviderException(feature: Feature, error: unknown) {
  const name = error instanceof Error ? error.name : '';
  providerDiagnostic(
    feature,
    'provider_error',
    name === 'TypeError'
      ? 'type_error'
      : name === 'ReferenceError'
        ? 'reference_error'
        : name === 'RangeError'
          ? 'range_error'
          : 'other',
  );
}

export async function withProviderStage<T>(
  feature: Feature,
  stage: Stage,
  work: () => Promise<T>,
): Promise<T> {
  providerDiagnostic(feature, stage, 'started');
  try {
    const result = await work();
    providerDiagnostic(feature, stage, 'completed');
    return result;
  } catch (error) {
    providerDiagnostic(feature, stage, 'failed');
    throw error;
  }
}

/** Maps only known workflow states, never free-form provider messages or validation reasons. */
export function reportWorkflowOutcome(
  feature: Feature,
  status: string,
  providerErrorCode?: string,
  validationReason?: string,
) {
  if (status === 'needs_clarification') {
    try {
      providerDiagnostic(
        feature,
        'validation',
        workflowClarificationDiagnostic(validationReason),
      );
    } catch {
      // Observability must not alter clarification, evidence validation or the UI outcome.
    }
  }
  if (status === 'budget_exceeded') {
    try {
      providerDiagnostic(
        feature,
        'validation',
        workflowBudgetDiagnostic(validationReason),
      );
    } catch {
      // Optional observation must not replace the original workflow outcome.
    }
  }
  if (status === 'unavailable') {
    try {
      providerDiagnostic(
        feature,
        'workflow',
        workflowUnavailableDiagnostic(validationReason),
      );
    } catch {
      // Optional native observation must not change the original failure.
    }
  }
  if (status === 'stale_evidence') {
    // Diagnosis must not change cancellation, source validation or the UI result.
    try {
      providerDiagnostic(
        feature,
        'validation',
        staleEvidenceDiagnostic(validationReason),
      );
    } catch {}
  }
  if (status === 'invalid_output') {
    providerDiagnostic(
      feature,
      'validation',
      invalidOutputDiagnostic(validationReason),
    );
  }
  switch (providerErrorCode) {
    case 'authentication_required':
    case 'credential_unavailable':
    case 'internal_error':
    case 'malformed_response':
    case 'invalid_provider':
    case 'invalid_request':
    case 'provider_unavailable':
    case 'rate_limited':
    case 'safety_refusal':
    case 'unsupported_capability':
    case 'unsupported_input':
      providerDiagnostic(feature, 'provider_error', providerErrorCode);
      break;
  }
  switch (status) {
    case 'result':
    case 'invalid_output':
    case 'needs_clarification':
    case 'cancelled':
    case 'consent_required':
    case 'provider_unavailable':
    case 'budget_exhausted':
    case 'unavailable':
    case 'budget_exceeded':
    case 'stale_evidence':
      providerDiagnostic(feature, 'workflow', status);
      break;
    default:
      providerDiagnostic(feature, 'workflow', 'other');
  }
}
