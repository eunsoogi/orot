import { workflowClarificationDiagnostic } from './workflowClarificationDiagnostic';
import { workflowBudgetDiagnostic } from './workflowBudgetDiagnostic';
import { workflowUnavailableDiagnostic } from './workflowUnavailableDiagnostic';
import { staleEvidenceDiagnostic } from './staleEvidenceDiagnostic';
import { NativeModules } from 'react-native';

import { optionalSettingsManagerModule } from '../native/settingsManagerModule';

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

/** Keep the existing launch opt-ins separate; keyboard, sync timing and cold trace are native independent scopes. */
export function readProviderDiagnosticsBridge(
  scope: ScopedOptIn = 'enabled',
): ProviderDiagnosticsBridge | undefined {
  try {
    const bridge = readBridge();
    if (!bridge) return;
    if (scope === 'coldOverview') {
      const manager = optionalSettingsManagerModule();
      const settings = manager?.settings ?? manager?.getConstants?.().settings;
      return settings?.OROT_COLD_OVERVIEW_TRACE === 'enabled' &&
        typeof bridge.report === 'function'
        ? bridge
        : undefined;
    }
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
    const known: Readonly<Record<string, Outcome>> = {
      'The task responder returned malformed structured output.': 'task_json',
      'The task requires a source-kind lookup before its final answer.':
        'task_required_source',
      'The read selection was invalid.': 'staged_scout_rejected',
      'The task responder returned an invalid envelope: consulted_shape.':
        'staged_consulted_writer_shape',
      'The model did not call the chosen read.': 'staged_read_not_chosen',
      'The model did not perform the required evidence lookup.':
        'task_required_lookup',
      'The model must request evidence through a provider tool call.':
        'task_tool_protocol',
      'An evidence-independent response must not claim source citations.':
        'task_independent_citations',
      'The task responder returned an invalid envelope: json.':
        'task_envelope_json',
      'The task responder returned an invalid envelope: object.':
        'task_envelope_object',
      'The task responder returned an invalid envelope: type.':
        'task_envelope_type',
      'The task responder returned an invalid envelope: citations.':
        'task_envelope_citations',
      'The task responder returned an invalid envelope: value.':
        'task_envelope_value',
      'The task responder returned an invalid envelope: fields.':
        'task_envelope_fields',
      'The task responder returned an invalid envelope: need.':
        'task_envelope_need',
      'The result cited evidence outside the current validated evidence set.':
        'task_citations',
      'The task result did not pass local validation.': 'task_schema',
      'The selected model returned an incomplete or unsupported response.':
        'task_incomplete',
    };
    // Map exact evidence-policy reasons to fixed tokens; never send free-form task text to native.
    providerDiagnostic(
      feature,
      'validation',
      validationReason && Object.hasOwn(known, validationReason)
        ? known[validationReason]!
        : 'other',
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
