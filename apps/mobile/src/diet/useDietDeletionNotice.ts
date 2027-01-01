import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import { useDietRemovalReady } from './dietRemovalFocus';
import type { DietSession, DietSessionState } from './dietSession';

/** The committed deletion owns one focus and announcement, not a restorable row. */
export function useDietDeletionNotice(
  session: DietSession,
  state: DietSessionState,
  active: boolean,
) {
  const notice = state.deletionNotice;
  const ready = useDietRemovalReady(session, notice);
  const moves = useRef(0);
  const last = useRef<typeof notice>(null);
  if (notice && notice !== last.current) {
    last.current = notice;
    moves.current++;
  }
  const current = () => session.getState().deletionNotice === notice;
  useEffect(() => {
    if (
      notice &&
      session.getState().deletionNotice === notice &&
      (!active || state.date !== notice.date)
    )
      session.update({ deletionNotice: null });
  }, [notice, active, state.date, session]);
  return {
    titleFocusKey:
      notice && active && ready && state.date === notice.date
        ? `deleted:${moves.current}`
        : null,
    announce: () => {
      if (
        !notice ||
        !current() ||
        !active ||
        session.getState().date !== notice.date
      )
        return;
      session.update({ deletionNotice: null });
      AccessibilityInfo.announceForAccessibilityWithOptions(t('diet.deleted'), {
        queue: true,
      });
      if (notice.selectionEnded)
        AccessibilityInfo.announceForAccessibilityWithOptions(
          t('diet.export.selectionEnded'),
          { queue: true },
        );
    },
  };
}
