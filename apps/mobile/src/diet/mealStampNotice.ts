import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { useDietSession } from './dietSession';
import { hasMealPhotoStamps } from './stampedDietRepository';

/**
 * "식사는 저장했어요. 저장 공간이 부족해 사진 시각 표시는 나중에 다시 준비할게요." (SPEC 3.1.1,
 * DESIGN_SPEC 7.2): read once, right after the save that put stamping off, by the screen that
 * saved, or by the detail that save opens. It travels in the diet session to the screen that shows it and joins that screen's
 * single `DietNotice`, so it never stacks with another banner or reaches an unrelated screen.
 */
export function takeStampNotice(
  repository: DietRepository,
  mealId?: string,
): string | null {
  return hasMealPhotoStamps(repository) &&
    repository.stampNotices.takeStorageFull(mealId)
    ? t('diet.notice.stampDeferredStorageFull')
    : null;
}

/** One notice text from several parts, or null when there is none. */
export function joinNotices(
  ...parts: readonly (string | null | undefined)[]
): string | null {
  const shown = parts.filter(Boolean);
  return shown.length ? shown.join('\n') : null;
}

/** The notice arrives with a screen change, so VoiceOver hears the stamping part once. */
export function announceStampNotice(text: string | null | undefined) {
  const message = t('diet.notice.stampDeferredStorageFull');
  if (text?.includes(message))
    AccessibilityInfo.announceForAccessibility(message);
}

/**
 * Shows on the home the notice left for it (`homeNotice`, set by 등록 확인 after it has gone
 * back), taken once when it arrives. It belongs to the date shown then: another date drops
 * it, and "사진 추가" or a newer notice replaces it as before.
 */
export function useHomeNotice(
  setNotice: Dispatch<SetStateAction<DietNoticeContent | null>>,
  active = true,
) {
  const [state, session] = useDietSession();
  const carried = state.homeNotice;
  const date = state.date;
  const shown = useRef<{ notice: DietNoticeContent; date: string } | null>(
    null,
  );
  useEffect(() => {
    if (!active || !carried) return;
    session.update({ homeNotice: null });
    const notice = { message: carried };
    shown.current = { notice, date };
    setNotice(notice);
    announceStampNotice(carried);
  }, [active, carried, date, session, setNotice]);
  useEffect(() => {
    const last = shown.current;
    if (!last || last.date === date) return;
    shown.current = null;
    setNotice(current => (current === last.notice ? null : current));
  }, [date, setNotice]);
}
