import { t } from '../i18n';
import type { AlbumRetrySelection } from './albumRetrySelection';
import { failureNotice } from './dietRegistration';
import { importFailureMessage } from './mealPhotoErrors';
import type { DietNoticeContent } from './DietNotice';

export function albumFailureNotice(selection: AlbumRetrySelection | undefined) {
  const remaining = selection?.items ?? [];
  return failureNotice(
    remaining.map(item => item.reason),
    remaining.map(item => item.position),
  );
}

export function albumRetryActions(
  selection: AlbumRetrySelection | undefined,
  retry: (ids: readonly string[], origin: string) => void,
  disabled = false,
): DietNoticeContent['retryActions'] {
  const items = selection?.items ?? [];
  if (!items.length) return undefined;
  const mixed = new Set(items.map(item => item.reason)).size > 1;
  return [
    ...items.map(item => ({
      title: `${item.position}. ${t('diet.retry')}`,
      summary: mixed ? importFailureMessage(item.reason) : undefined,
      accessibilityLabel: [
        t('diet.retry'),
        t('diet.review.failedPositions', { positions: String(item.position) }),
        mixed ? importFailureMessage(item.reason) : null,
      ]
        .filter(Boolean)
        .join(', '),
      onPress: () => retry([item.id], `diet-album-retry-${item.position}`),
      disabled,
      testID: `diet-album-retry-${item.position}`,
    })),
    {
      title: t('diet.day.retryFailed'),
      onPress: () =>
        retry(
          items.map(item => item.id),
          'diet-album-retry-all',
        ),
      disabled,
      testID: 'diet-album-retry-all',
    },
  ];
}

/** Keep unrelated notice text/actions; only replace the previously displayed retry failure. */
export function refreshAlbumRetryNotice(
  previous: DietNoticeContent,
  before: string | undefined,
  selection: AlbumRetrySelection,
  retry: (ids: readonly string[], origin: string) => void,
): DietNoticeContent | null {
  const after = albumFailureNotice(selection);
  const retryActions = albumRetryActions(selection, retry);
  const message = before
    ? previous.message.replace(before, after ?? '').trim()
    : previous.message;
  return message || retryActions?.length
    ? { ...previous, message, retryActions }
    : null;
}
