import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import type {
  RecordingDeletionTimingMark,
  RecordingDeletionTimingProbe,
  RecordingDeletionTimingSpan,
  RecordingDeletionTimingOutcome,
} from './recordingDeletionTiming';

function report(
  stage:
    RecordingDeletionTimingMark | RecordingDeletionTimingSpan | 'operation',
  outcome: 'started' | 'completed' | 'failed' | 'unchanged',
) {
  try {
    readProviderDiagnosticsBridge()?.report(
      'recording_delete',
      stage.replaceAll('-', '_'),
      outcome,
    );
  } catch {
    // An opt-in bridge failure cannot alter the protected operation or its UI.
  }
}

const settled = (outcome: RecordingDeletionTimingOutcome) =>
  (
    ({
      success: 'completed',
      failure: 'failed',
      unchanged: 'unchanged',
    }) as const
  )[outcome];

const processProbe: RecordingDeletionTimingProbe = {
  mark: stage => report(stage, 'completed'),
  begin: stage => report(stage, 'started'),
  end: (stage, outcome) => report(stage, settled(outcome)),
  finish: outcome => report('operation', settled(outcome)),
};

/** Reuse the genuine screen's phase hooks with fixed tokens only, never a target or error. */
export function processRecordingDeletionProbe():
  RecordingDeletionTimingProbe | undefined {
  return readProviderDiagnosticsBridge() ? processProbe : undefined;
}
