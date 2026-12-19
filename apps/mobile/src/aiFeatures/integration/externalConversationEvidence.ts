import { publicSearchToolDefinitions } from './publicSearchToolDefinitions';
import { t } from '../../i18n';
import {
  protectedExternalReferences,
  type ProtectedExternalReferences,
} from './protectedExternalReferences';
import { wrapEvidenceSearch } from './wrapEvidenceSearch';
import { confirmDialog } from '../../ui/confirmDialog';
import { createEuropePmcEvidenceSearchTool } from '@orot/agent-runtime';
import type {
  EvidenceItem,
  EvidenceReference,
  ExternalMedicalQueryConsentPort,
} from '@orot/agent-runtime';
import type { EuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import { publicMedicalTopicLabels } from '../../agent/execution/publicWebQuery';
import type { JsonObject } from '@orot/model-runtime';

function referenceOnly({
  content: _content,
  ...reference
}: EvidenceItem): EvidenceReference {
  return reference;
}

/** Consent covers this exact query only, never a future turn or the model's separate payload. */
export const externalConversationConsent: ExternalMedicalQueryConsentPort = {
  authorize: async request => {
    const approved = await confirmDialog({
      title: t('externalMedicalEvidence.queryConsentTitle'),
      message: t('externalMedicalEvidence.queryConsentBody', {
        query: request.query,
      }),
      cancelLabel: t('externalMedicalEvidence.queryConsentCancel'),
      confirmLabel: t('externalMedicalEvidence.queryConsentConfirm'),
      signal: request.signal,
    });
    return approved && !request.signal.aborted ? 'authorized' : 'denied';
  },
};

/** Captures only validated adapter references for this run; invented external citations cannot validate. */
export function createExternalConversationEvidence(
  service: EuropePmcMedicalEvidenceService,
  consent = externalConversationConsent,
  options: {
    readonly requireAbstract?: boolean;
    readonly retainUnavailableCoverage?: true;
    readonly restoredReferences?: ProtectedExternalReferences;
  } = {},
) {
  const references = protectedExternalReferences(
    'europe-pmc',
    options.restoredReferences,
  );
  // A metadata-only hit cannot support a medical explanation. Filter the bounded service page
  // before the adapter's result limit so another available abstract can occupy that citation slot.
  const contextService: EuropePmcMedicalEvidenceService =
    options.requireAbstract
      ? {
          async search(query, searchOptions) {
            const result = await service.search(query, searchOptions);
            if (result.status !== 'available') return result;
            const publications = result.publications.filter(
              item => typeof item.abstract === 'string' && item.abstract.trim(),
            );
            return publications.length
              ? { status: 'available', publications }
              : { status: 'empty' };
          },
        }
      : service;
  const adapter = createEuropePmcEvidenceSearchTool({
    service: contextService,
    consent,
    retainUnavailableCoverage: options.retainUnavailableCoverage,
  });
  return {
    tool: {
      ...wrapEvidenceSearch(
        adapter,
        async (request, _runtime, dispatch) => {
          const batch = await dispatch();
          const result =
            options.requireAbstract && !('status' in batch)
              ? {
                  ...batch,
                  coverage: batch.coverage.map(item => ({
                    ...item,
                    truncated: true,
                  })),
                }
              : batch;
          if (!request.signal.aborted && !('status' in result))
            for (const item of result.items)
              references.add(referenceOnly(item));
          return result;
        },
        request => {
          const labels = publicMedicalTopicLabels(request.input);
          if (!labels)
            throw new Error('The public literature topics were invalid.');
          return { ...request, input: { query: labels.join(' AND ') } };
        },
      ),
      // The model may select a public concept but cannot send source text or identifiers.
      ...publicSearchToolDefinitions[1],
      parseInput(value: unknown) {
        return publicMedicalTopicLabels(value)
          ? (value as JsonObject)
          : undefined;
      },
    },
    snapshot: references.snapshot,
    validates(reference: EvidenceReference) {
      return references.validates(reference);
    },
  };
}
