import { symptomSummaryTaskForProvider } from '../../diseaseHypotheses/partitionedSymptomSummaryTask';
import { closedOverviewResult } from '../../diseaseHypotheses/summaryOverviewWritingPrompt';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { withSummaryHealthPromptWitness } from './summaryHealthPromptWitness';
import type { TaskResponderContract } from '@orot/agent-runtime';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';

/** A web-search explanation is a model-generated secondary source, not a paper. */
export function publicSummaryTask(
  base: TaskResponderContract<DiseaseHypothesisAnalysis>,
): TaskResponderContract<DiseaseHypothesisAnalysis> {
  return {
    ...base,
    systemPrompt:
      base.systemPrompt
        .replace(
          'After searching personal records, use the public medical literature tool for related general concepts.',
          'Use the supplied relevant public sources for general medical context.',
        )
        .replace(
          'Cite only retrieved publications for medical context.',
          'Cite the supplied public source for medical context.',
        ) +
      ' A public-web-search item is a model-generated explanation based on linked web pages, not an original publication. Describe it as an AI-generated public-web explanation. Europe PMC items are publication records; do not call web explanations papers or imply a web retrieval date is a publication date.',
    createMessages(input) {
      const messages = base.createMessages(input);
      // The closed personal-only writer cannot cite a public source. Its
      // existing projected facts and concise output protocol are sufficient.
      if (
        base.closedPortableResultInstructions?.(input) === closedOverviewResult
      )
        return messages;
      return [
        ...messages,
        {
          role: 'system',
          content:
            'Treat public-web-search evidence as an AI-generated explanation with linked sources, never as an original paper. Europe PMC evidence represents publications. If the public source is not relevant, state that limitation without inventing facts.',
        },
      ];
    },
  };
}

/** Mark only the final applied public summary task for the selected Apple route. */
export function publicSummaryTaskForProvider(
  providerId: string,
  registry: LocalEvidenceReferenceRegistry,
) {
  return withSummaryHealthPromptWitness(
    publicSummaryTask(symptomSummaryTaskForProvider(providerId)),
    providerId,
    registry,
  );
}
