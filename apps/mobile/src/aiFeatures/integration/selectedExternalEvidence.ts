import {
  defaultPublicSearchInput,
  runDefaultPublicSearch,
} from './defaultPublicSearch';
import type { ConversationEvidenceTool } from '../../conversationTools/conversationToolContribution';
import type { ProtectedExternalReferences } from './protectedExternalReferences';
import type {
  ExecutionConsentPort,
  EvidenceReference,
  ExternalMedicalQueryConsentPort,
} from '@orot/agent-runtime';
import type { EuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import type { requireSelectedAi } from './provider';
import { createExternalConversationEvidence } from './externalConversationEvidence';
import { createPublicWebEvidence } from './publicWebEvidence';
import type { AiFeatureLocalData } from './localData';
import { retainPublicWebResults } from './researchRetention';
import type { ResearchSessionLease } from '../../storage/researchArtifactStorage';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { isControlledPublicWebQuery } from '../../agent/execution/publicWebQuery';

/** Protected provenance only; fresh consent and current provider selection remain mandatory. */
export interface SelectedExternalEvidenceSnapshot {
  readonly literature: ProtectedExternalReferences;
  readonly web: ProtectedExternalReferences | null;
}

/** Offer each supported destination explicitly; neither adapter substitutes for the other. */
export function createSelectedExternalEvidence(input: {
  readonly selected: ReturnType<typeof requireSelectedAi>;
  readonly consent: ExecutionConsentPort;
  readonly literature: EuropePmcMedicalEvidenceService;
  readonly literatureConsent: ExternalMedicalQueryConsentPort;
  readonly requireAbstract?: boolean;
  readonly retainLiteratureUnavailable?: true;
  readonly recoverUnavailable?: boolean;
  readonly beforePublicWebDispatch?: (signal: AbortSignal) => Promise<boolean>;
  readonly onPublicWebResult?: (failureCode?: string) => void;
  readonly restored?: SelectedExternalEvidenceSnapshot;
  readonly loadData?: () => Promise<AiFeatureLocalData>;
  readonly originFeature?: string;
  readonly retentionSession?: ResearchSessionLease;
  readonly captureResearchInputs?: (
    signal: AbortSignal,
  ) => Promise<readonly SavedSummarySource[]>;
  readonly validateResearchInputs?: (signal: AbortSignal) => Promise<boolean>;
  readonly onResearchRetained?: (
    ids: readonly number[],
    signal: AbortSignal,
    references?: readonly import('@orot/agent-runtime').ToolSourceReference[],
    scope?: import('./toolReferenceIndex').RunCallIdentity,
  ) => Promise<void>;
}) {
  if (
    input.restored &&
    (!input.restored.literature || !Object.hasOwn(input.restored, 'web'))
  )
    throw new Error('Incomplete external provenance snapshot.');
  const literature = createExternalConversationEvidence(
    input.literature,
    input.literatureConsent,
    {
      requireAbstract: input.requireAbstract,
      retainUnavailableCoverage: input.retainLiteratureUnavailable,
      restoredReferences: input.restored?.literature,
    },
  );
  const web = createPublicWebEvidence({
    ...input,
    restoredReferences: input.restored?.web ?? undefined,
    beforeDispatch: async (query, signal) =>
      (isControlledPublicWebQuery(query) ||
        !input.validateResearchInputs ||
        (await input.validateResearchInputs(signal))) &&
      (!input.beforePublicWebDispatch || input.beforePublicWebDispatch(signal)),
  });
  if (input.restored && Boolean(web) !== Boolean(input.restored.web))
    throw new Error('External destination availability changed.');
  const publicWebTool =
    web && input.loadData
      ? retainPublicWebResults(
          web.tool,
          input.loadData,
          input.selected.provider.id,
          input.selected.modelId,
          input.originFeature ?? 'record_conversation',
          input.retentionSession,
          input.captureResearchInputs,
          input.onResearchRetained,
        )
      : web?.tool;
  const tools: ConversationEvidenceTool[] = [
    { ...literature.tool, explicitRoute: 'medical-literature' },
    ...(publicWebTool
      ? [
          {
            ...publicWebTool,
            initialLookup: {
              input: defaultPublicSearchInput,
              run: runDefaultPublicSearch,
            },
          },
        ]
      : []),
  ];
  return {
    tools,
    publicWebTool,
    usesPublicWeb: Boolean(web),
    snapshot: (): SelectedExternalEvidenceSnapshot => ({
      literature: literature.snapshot(),
      web: web?.snapshot() ?? null,
    }),
    validates: (reference: EvidenceReference) =>
      literature.validates(reference) || Boolean(web?.validates(reference)),
  };
}
