/**
 * Model steps that run with no tools on purpose (#3937 principle 6). Every
 * other model step builds its tools from `conversationToolDeclarations`.
 *
 * A step belongs here only when the app computes its whole input before the
 * model runs, so a read by the model could add nothing the step may use.
 * Each entry names the module that passes the empty tool list, why its input
 * needs no reads, and the issue that decided it. A test fails when a module
 * passes an empty tool list and is not listed, or when an entry goes stale.
 */
export interface ToolFreeModelStep {
  /** The behavior the step performs. */
  readonly step: string;
  /** Module path under `apps/mobile/src` that passes the empty tool list. */
  readonly module: string;
  readonly reason: string;
  /** Number of the issue that decided the step runs without tools. */
  readonly decidedBy: number;
}

export const toolFreeModelSteps: readonly ToolFreeModelStep[] = Object.freeze([
  {
    step: 'encounter transcript extraction',
    module: 'agent/encounter/extraction.ts',
    reason:
      'The confirmed transcript segments are the whole input, given as initial evidence; the step extracts only from them.',
    decidedBy: 28,
  },
  {
    step: 'calendar appointment classification',
    module: 'medicalAppointments/classificationWorkflow.ts',
    reason:
      'Each batch of calendar events is the whole input, given as initial evidence under the calendar consent scope; the step classifies only those events.',
    decidedBy: 108,
  },
  {
    step: 'health pattern answer presentation',
    module: 'aiFeatures/integration/healthPatternAnswerTask.ts',
    reason:
      'The app computes the pattern comparison before the model runs and gives it as one scoped receipt; the step only chooses an app-authored layout for that result.',
    decidedBy: 3811,
  },
  {
    step: 'health pattern question recommendation',
    module: 'aiFeatures/integration/healthPatternRecommendations.ts',
    reason:
      'The prepared health pattern summary is the whole input and holds no detailed records; the step only picks among app-eligible pattern questions.',
    decidedBy: 3811,
  },
]);
