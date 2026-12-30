import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureServices } from './featureServices';
import type { generateConversationVisitQuestions } from './conversationVisitQuestions';
import { registerConversationVisitTarget } from './conversationVisitTarget';
import { captureConversationVisitCandidates } from './captureConversationVisitCandidates';
import { visitQuestionGenerationField } from '../../ragConversation/conversationVisitQuestionGeneration';

type Ready = Extract<
  Awaited<ReturnType<typeof generateConversationVisitQuestions>>,
  { status: 'ready' }
>;

/** Saves the questions for the visit they were prepared for. A retry never
 * repeats the model call. */
export function prepareConversationVisitRetention(input: {
  result: Ready;
  question: string;
  answer: string;
  loadLocalData: () => Promise<AiFeatureLocalData>;
  registry: LocalEvidenceReferenceRegistry;
  registerSource: AiFeatureServices['registerVisitQuestionSource'];
}) {
  return async (signal: AbortSignal) => {
    const { result } = input;
    const target = await registerConversationVisitTarget({
      data: await input.loadLocalData(),
      registry: input.registry,
      appointment: result.appointment,
      signal,
    });
    if (!target) throw new Error('The visit source is unavailable.');
    const captured = captureConversationVisitCandidates({
      target,
      candidates: result.review.items
        .filter(item => item.origin === 'candidate')
        .map(item => item.question),
      retained: result.generation.retainedSource,
      register: input.registerSource,
      registry: input.registry,
    });
    return {
      question: input.question,
      answer: input.answer,
      providerId: result.selectedAi.provider.id,
      modelId: result.selectedAi.modelId,
      sources: captured.sources,
      citations: [],
      visitQuestions: {
        appointmentId: result.appointment.id,
        source: captured.source,
        candidates: captured.candidates,
      },
      ...visitQuestionGenerationField(result.review.generationMetadata),
    };
  };
}
