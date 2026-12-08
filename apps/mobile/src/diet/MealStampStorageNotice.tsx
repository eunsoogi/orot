import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../i18n';
import { DietNotice } from './DietNotice';
import { useDietRepository } from './dietSession';
import { hasMealPhotoStamps } from './stampedDietRepository';

/**
 * "식사는 저장했어요. 저장 공간이 부족해 사진 시각 표시는 나중에 다시 준비할게요." shown once,
 * inline, after a save whose stamped copies were put off because the device was full (SPEC
 * 3.1.1, DESIGN_SPEC 7.2). Ordinary stamping failures say nothing. The home picks up a notice
 * left by the 등록 확인 save when it comes back; the detail picks up one from a camera or
 * single album save when it opens, and, with `live`, one from its own "사진 추가". The home
 * does not listen while it is shown, so the detail that a camera save opens gets the notice.
 * The notice is announced once for VoiceOver because it arrives with a screen change.
 */
export function MealStampStorageNotice({
  live = false,
  resetKey = '',
}: {
  readonly live?: boolean;
  /** The notice belongs to this value, such as the home's date; a new value drops it. */
  readonly resetKey?: string;
}) {
  const repository = useDietRepository();
  const [shownFor, setShownFor] = useState<string | null>(null);
  const resetRef = useRef(resetKey);
  resetRef.current = resetKey;
  useEffect(() => {
    if (!hasMealPhotoStamps(repository)) return;
    const notices = repository.stampNotices;
    const take = () => {
      if (!notices.takeStorageFull()) return;
      setShownFor(resetRef.current);
      AccessibilityInfo.announceForAccessibility(
        t('diet.notice.stampDeferredStorageFull'),
      );
    };
    take();
    return live ? notices.subscribe(take) : undefined;
  }, [repository, live]);
  return shownFor === resetKey ? (
    <DietNotice
      notice={{ message: t('diet.notice.stampDeferredStorageFull') }}
    />
  ) : null;
}
