import { useIsFocused } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import type { SelectedAiResolverOptions } from '../aiFeatures/integration/provider';
import {
  checkingAccountSummary,
  readSettingsAccountSummary,
} from '../providers/selection/settingsAccountSummary';
import { providerSelectionText } from '../providers/selection/text';
import { t } from '../i18n';

/** Reads saved AI and account validity without starting sign-in or permission flows. */
export function useSettingsRouteSummaries(
  resolverOptions?: SelectedAiResolverOptions,
  selectedProvider = '',
) {
  const isFocused = useIsFocused();
  const [selectedAiSummary, setSelectedAiSummary] = useState(
    t('provider.selection.rowLoading'),
  );
  const [accountsSummary, setAccountsSummary] = useState(
    checkingAccountSummary,
  );

  useEffect(() => {
    // The root Settings screen stays mounted under detail routes; refresh its read-only summaries on return.
    if (!isFocused) return;
    let current = true;
    setSelectedAiSummary(t('provider.selection.rowLoading'));
    setAccountsSummary(checkingAccountSummary);

    const snapshot = readSettingsAccountSummary(resolverOptions);
    resolveSelectedAiProvider({
      ...snapshot.options,
      // An unread window size is not an unavailable model.
      allowPendingContext: true,
    })
      .then(selection => {
        if (!current) return;
        if (selection.status === 'ready') {
          // Model identity belongs in its detail screen; keep only actionable root statuses.
          setSelectedAiSummary('');
        } else if (selection.status === 'selection-required') {
          setSelectedAiSummary(providerSelectionText.selectPrompt);
        } else {
          // An unavailable read cannot confirm that a cached provider label is still current.
          setSelectedAiSummary(t('provider.selection.rowUnavailable'));
        }
      })
      .catch(() => {
        if (current)
          setSelectedAiSummary(t('provider.selection.rowUnavailable'));
      });

    snapshot.summary.then(summary => {
      if (current) setAccountsSummary(summary);
    });

    return () => {
      current = false;
    };
  }, [isFocused, resolverOptions, selectedProvider]);

  return { selectedAiSummary, accountsSummary };
}
