import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { OverviewSummaryReceipt } from './overviewSummaryReceipt';

type Secure = typeof import('../storage/secureDatabase');
declare const require: (path: '../storage/secureDatabase') => Secure;

type Input = {
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly receipt: OverviewSummaryReceipt;
  readonly current: () => boolean;
  readonly signal: AbortSignal;
};

/** No search or model-supplied identity. Reprove both the exact Conversation
 * parent and its committed original before releasing the displayed sections. */
export async function readOverviewSummaryToolSource({
  data,
  registry,
  receipt,
  current,
  signal,
}: Input) {
  const owned = () => !signal.aborted && current() && receipt.current();
  if (
    !data.summaryArtifactDiscovery ||
    !owned() ||
    !(await receipt.confirmProtected()) ||
    !owned()
  )
    return;
  const secure = require('../storage/secureDatabase');
  const db = await secure.openLocalAgentMemoryDatabase();
  const isCurrent = () =>
    owned() && secure.isCurrentLocalAgentMemoryDatabase(db);
  const confirmProtected = async () =>
    isCurrent() && (await receipt.confirmProtected()) === true && isCurrent();
  const storage = createConversationArtifactStorage(
    db,
    secure.isCurrentLocalAgentMemoryDatabase,
  );
  if (!(await confirmProtected())) return;

  const exact = async (demand: AbortSignal) => {
    if (demand.aborted || !(await confirmProtected())) return;
    const sections = await storage.readExactHealthSummarySections({
      artifactId: receipt.artifactId,
      revision: receipt.revision,
      lease: receipt.lease,
      current: () => !demand.aborted && isCurrent(),
      confirmProtected,
    });
    if (!sections.length || demand.aborted || !(await confirmProtected()))
      return;
    return sections;
  };
  const before = await exact(signal);
  if (!before) return;
  const discovery = await data.summaryArtifactDiscovery(registry);
  const read = async (demand: AbortSignal) => {
    if (demand.aborted || !(await confirmProtected())) return;
    const detail = await discovery.read(receipt.summaryId, demand);
    if (
      detail?.metadata.type !== 'symptom_summary' ||
      detail.metadata.id !== receipt.summaryId ||
      detail.metadata.revision !== receipt.revision ||
      detail.sourceStatus !== 'current' ||
      detail.content.presentation !== 'symptom_summary' ||
      detail.content.savedSummary?.status !== 'saved' ||
      detail.content.savedSummary.sourceChanged
    )
      return;
    const latest = await exact(demand);
    return latest &&
      stableJson(latest) === stableJson(before) &&
      isCurrent() &&
      !demand.aborted
      ? detail
      : undefined;
  };
  const detail = await read(signal);
  if (!detail) return;
  return {
    detail,
    read,
    content:
      'overview_health_summary: ' +
      JSON.stringify({
        period: receipt.window,
        sections: before.map(
          ({ title, summary, missingData, uncertainty }) => ({
            title,
            summary,
            missingData,
            uncertainty,
          }),
        ),
        omittedUnsupportedContent:
          detail.content.omittedUnsupportedContent === true,
        incompleteEvidence: detail.content.incompleteEvidence === true,
        kind: 'generated_health_summary_not_medical_fact',
      }),
  };
}
