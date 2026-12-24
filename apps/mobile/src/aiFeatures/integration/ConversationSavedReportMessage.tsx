import { dailyReportSectionDisplay } from '../../ragConversation/dailyReportSectionDisplay';
import type { DailyReportSectionDisplay } from '../../ragConversation/dailyReportSectionLayout';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { useEffect, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { AiFeatureServices } from './featureServices';
import type { ConversationEntryContext } from './conversationIntent';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import { conversationDailyReportText } from './conversationDailyReportText';
import { t } from '../../i18n';
import { dailyReportPresentationOwnerLost } from './dailyReportPresentationOwnerLost';

/** Legacy card restoration is lookup-only and joins the transcript without reopening a generation form. */
export function ConversationSavedReportMessage({
  target,
  services,
  onOpenSource,
}: {
  target: NonNullable<ConversationEntryContext['dailyReport']>;
  services: Pick<AiFeatureServices, 'dailyReport'>;
  onOpenSource: (source: EvidenceReference) => void;
}) {
  const targetKey = JSON.stringify([
    target.identity.key,
    target.runId,
    target.revision,
  ]);
  const [displayKey, setDisplayKey] = useState<string>();
  const [content, setContent] = useState('');
  const [sections, setSections] =
    useState<readonly DailyReportSectionDisplay[]>();
  useEffect(() => {
    let controller: AbortController | undefined;
    async function restore(read: AbortController) {
      // Shown as saved: no source check. Sources resolve only when the
      // source panel is opened (the conversation's resolver scope).
      const saved = await services.dailyReport?.lookup(
        target.identity,
        read.signal,
        'overview-presentation',
      );
      if (read.signal.aborted) return;
      // A replaced store owner: read the new owner's saved values.
      if (saved && dailyReportPresentationOwnerLost(saved)) return refresh();
      if (
        !saved ||
        saved.status !== 'saved' ||
        saved.runId !== target.runId ||
        saved.revision !== target.revision
      ) {
        setDisplayKey(targetKey);
        setContent(t('dailyReport.sourceError'));
        return;
      }
      setDisplayKey(targetKey);
      setContent(conversationDailyReportText(saved));
      setSections(dailyReportSectionDisplay(saved));
    }
    const refresh = () => {
      // Fence the old read before clearing: a late lookup/source result must not resurrect deleted prose.
      controller?.abort();
      setDisplayKey(undefined);
      setContent('');
      setSections(undefined);
      const read = new AbortController();
      controller = read;
      restore(read).catch(() => {
        if (!read.signal.aborted) {
          setDisplayKey(targetKey);
          setContent(t('dailyReport.lookupError'));
        }
      });
    };
    const unsubscribeClear = subscribeLocalDataClear(refresh);
    const unsubscribeSource = subscribeLocalSourceDeletion(refresh);
    refresh();
    return () => {
      controller?.abort();
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [target, targetKey, services]);
  if (!content || displayKey !== targetKey) return null;
  return (
    <ConversationMessage
      message={{
        id: 0,
        restoredHistory: true,
        role: 'assistant',
        content,
        dailyReport: target,
        ...(sections ? { dailyReportSections: sections } : {}),
        citations: [],
      }}
      onOpenSource={onOpenSource}
      onLinkError={() => {
        setContent(t('dailyReport.sourceError'));
      }}
    />
  );
}
