import { t } from '../../i18n';
import type { Presentation } from '../../providers/selection/conversationModelPresentation';

export {
  resolvedProviderPresentation,
  type Presentation,
} from '../../providers/selection/conversationModelPresentation';

/** A saved remote label must be announced separately from readiness. */
export function providerControlCopy(shown: Presentation) {
  const named =
    shown.status === 'ready' ||
    shown.status === 'saved' ||
    shown.status === 'saved-chatgpt' ||
    shown.status === 'saved-chatgpt-unverified' ||
    shown.status === 'saved-unavailable';
  const value = named
    ? shown.name
    : shown.status === 'selection-required'
      ? t('provider.selection.rowPrompt')
      : shown.status === 'loading'
        ? t('provider.selection.rowLoading')
        : shown.status === 'catalog-unconfirmed'
          ? t('provider.selection.rowOpenSettings')
          : t('provider.selection.rowUnavailable');
  const rowLabel = `${t('provider.selection.rowTitle')}, ${
    shown.status === 'saved-chatgpt'
      ? t('provider.selection.rowSavedPendingLabel', { model: value })
      : shown.status === 'saved-chatgpt-unverified'
        ? t('provider.selection.rowSavedUnverifiedLabel', { model: value })
        : shown.status === 'saved-unavailable'
          ? `${value}. ${shown.detail ?? t('provider.selection.rowUnavailable')}`
          : value
  }`;

  return {
    local: named && shown.local,
    value,
    rowLabel,
    detail: shown.status === 'saved-unavailable' ? shown.detail : undefined,
    busy:
      shown.status === 'loading' ||
      shown.status === 'saved' ||
      shown.status === 'saved-chatgpt',
  };
}
