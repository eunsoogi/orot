/**
 * Model steps without an offered tool pool. An internal selector can use a
 * single private function as its output format. It cannot offer that function
 * to a Conversation turn. A feature that has not migrated yet is never a
 * helper just because the app supplied its whole input.
 */
type OutputUse =
  | 'choose-next-step'
  | 'input-to-later-step'
  | 'checked-opening'
  | 'confirmed-photo'
  | 'owner-exception';

interface ToolFreeStep {
  readonly step: string;
  /** Repository-relative source that builds or dispatches this request. */
  readonly module: string;
}

type IntentionalStep = ToolFreeStep & {
  readonly use: OutputUse;
  readonly reason: string;
  readonly decision?: string;
};

const mobile = 'apps/mobile/src/';
const runtime = 'packages/agent-runtime/src/';
const integration = mobile + 'aiFeatures/integration/';
const ownerDecision =
  'https://github.com/eunsoogi/orot/issues/3938#issuecomment-7740739144';

/** The output has one of the reviewed uses below. The two exceptions are
 * explicit owner decisions for the named steps, never a general exemption. */
export const toolFreeModelSteps: readonly IntentionalStep[] = Object.freeze([
  {
    step: 'conversation template selection',
    module: runtime + 'multiAgent/conversationTemplateProposal.ts',
    use: 'choose-next-step',
    reason: 'The app uses the chosen intent to route the request.',
  },
  {
    step: 'opening line and review',
    module: runtime + 'multiAgent/contextualInitialReply.ts',
    use: 'checked-opening',
    reason: 'A second pass rejects an opening that makes a factual claim.',
  },
  {
    step: 'summary of earlier turns',
    module: runtime + 'conversationContext/summaryRequest.ts',
    use: 'input-to-later-step',
    reason: 'A later turn consumes the summary as conversation context.',
  },
  {
    step: 'memory request classification',
    module: integration + 'classifyHealthSummaryMemory.ts',
    use: 'choose-next-step',
    reason: 'The request kind determines whether to offer a section.',
  },
  {
    step: 'health summary section selection',
    module: integration + 'rememberHealthSummarySection.ts',
    use: 'choose-next-step',
    reason: 'An opaque slot selects app-owned text for a local bookmark.',
  },
  {
    step: 'food photo recognition',
    module: mobile + 'diet/classifyDayPhotos.ts',
    use: 'confirmed-photo',
    reason: 'The user reviews the food recognized in a submitted photo.',
  },
  {
    step: 'meal menu recognition',
    module: mobile + 'diet/mealMenuRecognitionSend.ts',
    use: 'confirmed-photo',
    reason: 'The user confirms the menu derived from the meal photos.',
  },
  {
    step: 'observations from previously sent photos',
    module: mobile + 'healthEvidence/conversationPhotoAnalysis.ts',
    use: 'input-to-later-step',
    reason:
      'A later analysis uses the filtered observations as evidence. The photo step produces no answer.',
  },
  {
    step: 'calendar appointment classification',
    module: mobile + 'medicalAppointments/classificationWorkflow.ts',
    use: 'owner-exception',
    reason: 'The owner chose to keep calendar classification tool-free.',
    decision: ownerDecision,
  },
  {
    step: 'recording title',
    module: mobile + 'recording/recordingTitleRequest.ts',
    use: 'owner-exception',
    reason: 'The owner chose to keep the transcript-only title tool-free.',
    decision: ownerDecision,
  },
]);

/** Each owner removes its entry as the feature starts using tools. This
 * list may shrink only. Remove the list once the final feature moves. */
export const modelStepsAwaitingTools: readonly (ToolFreeStep & {
  readonly issue: number;
})[] = Object.freeze([
  {
    step: 'health pattern answer',
    module: integration + 'healthPatternAnswerTask.ts',
    issue: 3960,
  },
  {
    step: 'health pattern question suggestions',
    module: integration + 'healthPatternRecommendations.ts',
    issue: 3960,
  },
  {
    step: 'recording medication and plan candidates',
    module: mobile + 'agent/encounter/extraction.ts',
    issue: 3968,
  },
  {
    step: 'recording recap',
    module: runtime + 'recap/extract.ts',
    issue: 3968,
  },
  {
    step: 'conversation photo answer',
    module: integration + 'sendConversationPhotoImage.ts',
    issue: 3970,
  },
  {
    step: 'conversation file answer',
    module: integration + 'sendConversationSelectedFile.ts',
    issue: 3970,
  },
  {
    step: 'daily summary without local reads',
    // The feature selects this branch before the budget adapter forwards it.
    module: integration + 'dailyReportModel.ts',
    issue: 3942,
  },
]);
