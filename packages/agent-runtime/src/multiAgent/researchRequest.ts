import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import type {
  AllowedEvidenceScope,
  EvidenceNeed,
  EvidenceSearchTool,
  MultiAgentBudget,
} from './contracts';
import { isSourceAllowed } from './evidence';
import {
  EUROPE_PMC_QUERY_GUIDANCE,
  EUROPE_PMC_SOURCE_ID,
  EUROPE_PMC_TOOL_ID,
} from './literatureQueryGuidance';
import { formatRequestMessages } from './prompts';
import { researcherPrompt, researcherSchema } from './protocol';
import { requestControls } from './requestControls';

export async function buildResearchRequest(
  provider: LanguageModelProvider,
  request: string,
  need: EvidenceNeed,
  allowedScope: AllowedEvidenceScope,
  tools: readonly EvidenceSearchTool[],
  budget: MultiAgentBudget,
  portable = false,
): Promise<LanguageModelRequest> {
  const body = await researcherPrompt(request, need, tools, allowedScope, budget);
  // Source-specific search language must not affect local records or an unavailable tool.
  const canSearchEuropePmc =
    allowedScope.timeRange === undefined &&
    isSourceAllowed(allowedScope, 'external_medical', EUROPE_PMC_SOURCE_ID) &&
    tools.some((tool) => tool.id === EUROPE_PMC_TOOL_ID && tool.sourceKind === 'external_medical');
  const messages = await formatRequestMessages(
    'You are the EvidenceResearcher. Select one allowlisted read-only search request. ' +
      'Do not answer the task or expand the allowed source and time scope.' +
      (canSearchEuropePmc ? ` ${EUROPE_PMC_QUERY_GUIDANCE}` : ''),
    [{ role: 'user', content: body }],
  );
  const result: LanguageModelRequest = {
    messages,
    ...requestControls(provider, budget, 0),
  };
  // Fresh opted-in tasks send the complete raw catalog in the existing
  // portable JSON prompt; local parsing and tool-specific admission stay authoritative.
  return provider.capabilities.structuredOutput &&
    !(portable && budget.contextProfile === 'analysis_8k')
    ? {
        ...result,
        responseFormat: {
          name: 'evidence_research_plan',
          schema: researcherSchema(tools),
        },
      }
    : result;
}
