import type { StoredMeal } from '@orot/storage';
import { useEffect } from 'react';
import { t } from '../i18n';
import { DietNotice } from './DietNotice';
import type { DietRouteActions } from './dietRouteActions';
import type { DietMenuResult, DietSession } from './dietSession';

type Notice = {
  readonly message: string;
  readonly tone: 'info' | 'warning' | 'danger';
  readonly action?: 'settings' | 'retry';
};

function foundNotice(result: DietMenuResult): Notice {
  const lines = [
    result.trigger === 'registration' && result.added > 0
      ? t('diet.menuResult.found', { count: result.added })
      : result.added > 0
        ? t('diet.menuResult.manualFound', { count: result.added })
        : t('diet.menuResult.manualNone'),
    // The size of one request can leave out even one of the first three.
    result.sentCount < result.photoCount
      ? t('diet.menuResult.usedFirst', {
          count: result.photoCount,
          used: result.sentCount,
        })
      : null,
    result.overflow > 0 ? t('diet.detail.menuLimit') : null,
  ];
  return { message: lines.filter(Boolean).join('\n'), tone: 'info' };
}

/** The stored result of the last analysis of this meal; skipped or running shows nothing. */
function failureNotice(stored: StoredMeal): Notice | null {
  const recognition = stored.menuRecognition;
  if (recognition?.status !== 'failed') return null;
  switch (recognition.reason) {
    case 'not_found':
      return { message: t('diet.menuResult.notFound'), tone: 'warning' };
    case 'offline':
      return { message: t('diet.menuResult.offline'), tone: 'warning' };
    case 'auth':
      return {
        message: t('diet.menuResult.auth'),
        tone: 'danger',
        action: 'settings',
      };
    case 'quota':
      return { message: t('diet.menuResult.quota'), tone: 'warning' };
    default:
      return {
        message: t('diet.menuResult.noReply'),
        tone: 'warning',
        action: 'retry',
      };
  }
}

/**
 * The menu analysis result above the meal detail (DESIGN_SPEC 5.2): what was filled in, to
 * be checked, or why nothing was. A found result shows once; a failure stays on the meal
 * until the next analysis.
 */
export function DietMenuRecognitionNotice({
  stored,
  result,
  session,
  actions,
  retrying,
  onRetry,
}: {
  readonly stored: StoredMeal;
  readonly result: DietMenuResult | null;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  const mealId = stored.meal.id;
  const found = result?.mealId === mealId ? result : null;
  // The found count belongs to this visit only.
  useEffect(
    () => () => {
      if (session.getState().menuResult?.mealId === mealId)
        session.update({ menuResult: null });
    },
    [mealId, session],
  );
  const notice = found ? foundNotice(found) : failureNotice(stored);
  if (!notice) return null;
  return (
    <DietNotice
      action={
        notice.action === 'settings'
          ? {
              title: t('diet.menuResult.openSettings'),
              onPress: () => actions.push('settings-accounts'),
              testID: 'diet-menu-open-accounts',
            }
          : notice.action === 'retry'
            ? {
                title: t('diet.menuResult.retry'),
                onPress: onRetry,
                disabled: retrying,
                testID: 'diet-menu-retry',
              }
            : undefined
      }
      notice={{ message: notice.message }}
      focusKey={`${mealId}:${notice.message}`}
      testID="diet-menu-result"
      tone={notice.tone}
    />
  );
}
