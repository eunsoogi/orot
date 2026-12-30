import { dailyReportSectionDisplay } from '../../ragConversation/dailyReportSectionDisplay';
import type { DailyReportSectionDisplay } from '../../ragConversation/dailyReportSectionLayout';
import {
  createDisplayReads,
  displayReadLocked,
} from '../../storage/unreadDisplay';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
} from '../../storage/localDataClearEvents';
import { useEffect, useState, type ReactNode } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { AiFeatureServices } from './featureServices';
import type { ConversationEntryContext } from './conversationIntent';
import type { DailyReportTask } from '../../ragConversation/ConversationTimelineMark';
import { ConversationMessage } from '../../ragConversation/ConversationMessage';
import { conversationDailyReportText } from './conversationDailyReportText';
import { t } from '../../i18n';
import { dailyReportPresentationOwnerLost } from './dailyReportPresentationOwnerLost';
import { DailyReportHeading } from './DailyReportHeading';

type Report = NonNullable<ConversationEntryContext['dailyReport']>;
type Props = {
  services: Pick<AiFeatureServices, 'dailyReport'>;
  onOpenSource: (source: EvidenceReference) => void;
};

/** Legacy card restoration is lookup-only and joins the transcript without reopening a generation form. */
export function ConversationSavedReportMessage({
  target,
  ...props
}: Props & { target: Report }) {
  return (
    <SavedReportMessage {...props} identity={target.identity} exact={target} />
  );
}

/** The card of a daily reminder shows the summary that is saved for its day
 * now, whatever result the card holds. Without one, only its title is left. */
export function ConversationReminderDayReport({
  identity,
  ...props
}: Props & Pick<DailyReportTask, 'identity'>) {
  return (
    <SavedReportMessage
      {...props}
      identity={identity}
      empty={<DailyReportHeading identity={identity} />}
    />
  );
}

function SavedReportMessage({
  identity,
  exact,
  empty = null,
  services,
  onOpenSource,
}: Props & {
  identity: Report['identity'];
  exact?: Report;
  empty?: ReactNode;
}) {
  const targetKey = JSON.stringify([
    identity.key,
    exact?.runId,
    exact?.revision,
  ]);
  const [shown, setShown] = useState<Report>();
  const [displayKey, setDisplayKey] = useState<string>();
  const [content, setContent] = useState('');
  const [sections, setSections] =
    useState<readonly DailyReportSectionDisplay[]>();
  useEffect(() => {
    let controller: AbortController | undefined;
    const display = createDisplayReads();
    // The last read gave no result: a lock kept it waiting, or it failed.
    let unread = false;
    async function restore(read: AbortController) {
      if (await displayReadLocked()) {
        if (!read.signal.aborted) unread = true;
        return;
      }
      if (read.signal.aborted) return;
      // Shown as saved: no source check. Sources resolve only when the
      // source panel is opened (the conversation's resolver scope).
      const saved = await services.dailyReport?.lookup(
        identity,
        read.signal,
        'overview-presentation',
      );
      if (read.signal.aborted) return;
      // A replaced store owner: read the new owner's saved values.
      if (saved && dailyReportPresentationOwnerLost(saved)) return refresh();
      // This says nothing about the report, so it is not a changed one.
      if (!saved || saved.status === 'error')
        throw new Error('The saved report could not be read.');
      if (!exact && ['missing', 'deleted'].includes(saved.status))
        return setContent('');
      if (
        saved.status !== 'saved' ||
        (exact &&
          (saved.runId !== exact.runId || saved.revision !== exact.revision))
      ) {
        setDisplayKey(targetKey);
        setContent(t('dailyReport.sourceError'));
        return;
      }
      setDisplayKey(targetKey);
      setShown({ identity, runId: saved.runId, revision: saved.revision });
      setContent(conversationDailyReportText(saved));
      setSections(dailyReportSectionDisplay(saved));
    }
    const start = () => {
      controller?.abort();
      unread = false;
      const read = new AbortController();
      controller = read;
      const begun = display.begin();
      restore(read).catch(async () => {
        const reason = await begun.reason();
        if (read.signal.aborted) return;
        if (reason === 'again') return start();
        unread = true;
        if (reason === 'waiting') return;
        setDisplayKey(targetKey);
        setContent(t('dailyReport.lookupError'));
      });
    };
    const refresh = () => {
      // Fence the old read before clearing: a late lookup/source result must not resurrect deleted prose.
      controller?.abort();
      setDisplayKey(undefined);
      setContent('');
      setShown(undefined);
      setSections(undefined);
      start();
    };
    // A card that shows its report, or a changed one, reads nothing here.
    const stopReadable = display.onReadable(() => {
      if (unread) start();
    });
    const unsubscribeClear = subscribeLocalDataClear(refresh);
    const unsubscribeSource = subscribeConversationSourceDeletion(refresh);
    refresh();
    return () => {
      controller?.abort();
      stopReadable();
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [identity, exact, targetKey, services]);
  if (!content || displayKey !== targetKey) return <>{empty}</>;
  return (
    <ConversationMessage
      message={{
        id: 0,
        restoredHistory: true,
        role: 'assistant',
        content,
        dailyReport: exact ?? shown,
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
