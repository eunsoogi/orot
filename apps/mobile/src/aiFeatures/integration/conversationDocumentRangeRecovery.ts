import {
  fitsAnalysisContext,
  type EvidenceItem,
  type EvidenceReference,
  type EvidenceSearchTool,
  type TaskResponderContract,
} from '@orot/agent-runtime';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import { appDataReads } from '../../conversationTools/appDataReads';
import { compactDocumentSourcesAreData } from '../../ragConversation/compactRoutedDocumentEvidence';
import {
  validDocumentExcerptCoverage,
  type AdmittedDocumentExcerpt,
} from '../../generatedReports/documentExcerptCoverage';
import { stableEvidenceReference } from './stableEvidenceReference';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { planOwnedConversationDocumentWindows } from './conversationDocumentWindowPlan';
import { isObject } from '../../ragConversation/taskHistory';

const prefix = 'medical_document: ';

type WindowPlan = {
  readonly content: string;
  readonly originalContent: string;
  readonly receipt: AdmittedDocumentExcerpt;
};

/** Live-only owner for the 4K staged report. No cold/native lease carries
 * partial ranges forward unless a finished original report saved them. */
export function createConversationDocumentRangeRecovery(
  registry: LocalEvidenceReferenceRegistry,
  onAdmitted: (value: AdmittedDocumentExcerpt) => void,
) {
  const plans = new Map<string, WindowPlan>();
  let used: WindowPlan | undefined;
  return {
    tools(tools: readonly EvidenceSearchTool[]): readonly EvidenceSearchTool[] {
      return tools.map(tool =>
        tool.id === appDataReads.documents &&
        tool.execution === 'local_read_only'
          ? {
              ...tool,
              async search(request, runtime) {
                const result = await tool.search(request, runtime);
                if (
                  request.signal.aborted ||
                  !('items' in result) ||
                  result.items.length !== 1
                )
                  return result;
                const item = result.items[0]!;
                // Never narrow a page which could already fit as-is. The
                // shared staged graph still admits the full actual wire.
                if (
                  !item.content.startsWith(prefix) ||
                  fitsAnalysisContext(
                    { messages: [{ role: 'user', content: item.content }] },
                    4096,
                    4096,
                  )
                )
                  return result;
                const plan = await planOwnedConversationDocumentWindows(
                  registry,
                  item,
                  1,
                  request.signal,
                );
                const window = plan?.windows[0];
                if (
                  !plan?.unreflected.length ||
                  !window ||
                  request.signal.aborted
                )
                  return result;
                const coverage = {
                  version: 1 as const,
                  ranges: [{ start: window.start, end: window.end }],
                };
                if (!validDocumentExcerptCoverage(coverage, plan.original))
                  return result;
                const body: unknown = JSON.parse(
                  item.content.slice(prefix.length),
                );
                if (!isObject(body)) return result;
                plans.set(stableEvidenceReference(item), {
                  originalContent: item.content,
                  content:
                    prefix +
                    JSON.stringify({
                      ...body,
                      lines: window.text.split(/\r\n|\r|\n/u),
                      originalPageWindow: {
                        start: window.start,
                        end: window.end,
                        basis: 'utf16',
                      },
                    }),
                  receipt: {
                    alias: referenceOnly(item),
                    original: plan.original,
                    coverage,
                  },
                });
                return result;
              },
            }
          : tool,
      );
    },
    task<T>(base: TaskResponderContract<T>): TaskResponderContract<T> {
      return {
        ...base,
        createMessages(input) {
          const messages = base.createMessages(input);
          if (input.evidence.items.length !== 1) return messages;
          const item = input.evidence.items[0]!;
          const plan = plans.get(stableEvidenceReference(item));
          if (!plan || plan.originalContent !== item.content) return messages;
          let projected = false;
          const next = messages.map(message => {
            if (
              message.role !== 'user' ||
              typeof message.content !== 'string' ||
              !message.content.startsWith('{')
            )
              return message;
            const payload: unknown = JSON.parse(message.content);
            if (!isObject(payload) || !Array.isArray(payload.evidence))
              return message;
            const row = payload.evidence[0];
            if (
              payload.evidence.length !== 1 ||
              !isObject(row) ||
              row.evidenceId !== item.evidenceId ||
              row.content !== item.content
            )
              return message;
            projected = true;
            return {
              ...message,
              content: JSON.stringify({
                ...payload,
                evidence: [{ ...row, content: plan.content }],
              }),
            };
          });
          if (!projected) return messages;
          // A scout can observe the window; only the closed writer can mark
          // it for retention after the result's exact references validate.
          if (input.research?.canRequestEvidence === false) used = plan;
          return [
            {
              ...compactDocumentSourcesAreData,
              content:
                compactDocumentSourcesAreData.content +
                ' Use exact shown facts only. Do not claim the full page was used or add a general warning about the records.',
            },
            ...next,
          ];
        },
      };
    },
    finish(references: readonly EvidenceReference[], signal?: AbortSignal) {
      if (
        used &&
        !signal?.aborted &&
        references.some(
          ref =>
            stableEvidenceReference(ref) ===
            stableEvidenceReference(used!.receipt.alias),
        )
      )
        onAdmitted(used.receipt);
    },
  };
}
