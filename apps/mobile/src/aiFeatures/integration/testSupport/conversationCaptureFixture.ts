import type { EvidenceReference } from '@orot/agent-runtime';
import { diverseHistoryProfileFixture } from './diverseHistoryProfileFixture';
import { restoreConversationParentSource } from '../restoreConversationParentSource';
import { fingerprint } from '../evidenceUtils';

export async function conversationCaptureFixture() {
  const f = await diverseHistoryProfileFixture(1, false);
  const saved = (await f.storage.read('turn-0'))!;
  const revision = fingerprint(saved);
  const original: EvidenceReference = {
    sourceKind: 'generated_artifact',
    sourceId: saved.id,
    evidenceId: saved.id,
    sourceRevision: revision,
    evidenceRevision: revision,
    locator: { kind: 'generated_artifact', type: 'conversation_turn' },
    effectiveTime: null,
    reviewState: 'unreviewed',
  };
  const data = await f.input.loadLocalData();
  const alias = await restoreConversationParentSource(
    {
      kind: 'generated_conversation',
      reference: original,
      id: saved.id,
      revision,
    },
    f.input.registry,
    data,
    new AbortController().signal,
    async () => ({ revision, sourceStatus: 'current' }),
  );
  return {
    ...f,
    registry: f.input.registry,
    saved,
    original,
    data,
    alias: alias!.reference,
  };
}
