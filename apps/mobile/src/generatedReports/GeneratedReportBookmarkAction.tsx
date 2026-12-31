import { useRef, useState, useSyncExternalStore } from 'react';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { announceSaveNotice } from '../nextVisitQuestions/visitSaveNotice';
import type { GeneratedReportDetail } from './types';

const notStored = () => false;
const noSubscription = () => () => {};

/** A tap authorizes only the currently displayed original, never a new report or provider call. */
export function GeneratedReportBookmarkAction({
  bookmark,
  stored,
  current,
  blocked = false,
}: {
  readonly bookmark: NonNullable<GeneratedReportDetail['bookmarkOriginal']>;
  readonly stored?: GeneratedReportDetail['bookmarkStored'];
  readonly blocked?: boolean;
  readonly current: () => boolean;
}) {
  const pressing = useRef(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>(
    'idle',
  );
  const committed = useSyncExternalStore(
    stored?.subscribe ?? noSubscription,
    stored?.getSnapshot ?? notStored,
  );
  const kept = stored ? committed : status === 'saved';
  const save = async () => {
    if ((stored?.getSnapshot() ?? kept) || pressing.current || !current())
      return;
    pressing.current = true;
    setStatus('saving');
    try {
      const saved = await bookmark(current, () => {
        if (!current()) return;
        // Announce the actual new commit before other mounted owners follow
        // its visibility event. Speech failure cannot reverse a saved link.
        try {
          announceSaveNotice(t('savedMemory.generatedReportSaved'));
        } catch {
          // The durable kept state still provides the accessible button label.
        }
      });
      if (current()) setStatus(saved ? 'saved' : 'failed');
    } catch {
      if (current()) setStatus('failed');
    } finally {
      pressing.current = false;
    }
  };
  return (
    <>
      <AppButton
        title={t(
          kept
            ? 'savedMemory.generatedReportSaved'
            : 'savedMemory.bookmarkDiseasePossibilities',
        )}
        variant="neutral"
        testID="generated-report-bookmark-original"
        disabled={blocked || kept || status === 'saving'}
        onPress={() => {
          save();
        }}
      />
      {!kept && status === 'failed' ? (
        <AppText accessibilityLiveRegion="polite">
          {t('savedMemory.generatedReportUnavailable')}
        </AppText>
      ) : null}
    </>
  );
}
