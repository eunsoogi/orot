import { APPLE_PCC_PROVIDER_ID } from './privateCloudCompute';
import type { ProviderSelectionOption } from './types';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { modelSettingsPageGap } from '../../layout/providerSettingsPresentation';
import { providerSelectionText } from './text';
import type {
  ProviderSelectionPresentation,
  ProviderSelectionResolution,
} from './types';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';
import { appFontSizes } from '../../layout/appTypography';

/** Keeps copy mapping and layout tokens separate from provider-selection state transitions. */
export function resolutionMessage(
  resolution: ProviderSelectionResolution | null,
): string | null {
  if (!resolution || resolution.ok) return null;
  switch (resolution.reason) {
    case 'provider-unavailable':
      return resolution.message ?? providerSelectionText.unavailableProvider;
    case 'missing-capability':
      return providerSelectionText.unsupportedCapabilities;
    case 'selection-required':
    case 'selection-unavailable':
      // Selection failure still blocks confirmation; the owner removed this repeated notice.
      return null;
  }
}

/** Settings retains saved identity without treating an unloaded catalog as an availability claim. */
export function selectionSummaryMessage(input: {
  loading: boolean;
  loadError: boolean;
  available: boolean;
  displayName?: string;
  savedModelId?: string;
  storedLabel?: string;
  presentation: ProviderSelectionPresentation;
}): string {
  if (input.loading) return '';
  if (input.loadError) return providerSelectionText.storageLoadError;
  if (input.storedLabel)
    return `${providerSelectionText.selectedPrefix} ${input.storedLabel}`;
  if (input.available)
    return `${providerSelectionText.selectedPrefix} ${input.displayName ?? ''}`;
  if (!input.savedModelId) return providerSelectionText.selectPrompt;
  const identity = `${providerSelectionText.selectedPrefix} ${input.savedModelId}`;
  // Keep saved identity in every entry surface without duplicating availability warnings.
  return identity;
}

export const providerSelectionScreenStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: appColors.background },
  footer: {
    gap: appSpacing.compact,
    paddingTop: appSpacing.compact,
    backgroundColor: appColors.background,
  },
  // The same filled summary treatment is used in settings and feature entry.
  summary: {
    padding: appSpacing.lg,
    borderRadius: appRadii.card,
    borderWidth: 0,
    backgroundColor: appColors.surface,
  },
  scrollView: { flex: 1 },
  // Account rows and disclosures must remain scrollable in short viewports.
  container: {
    flexGrow: 1,
    gap: modelSettingsPageGap,
    padding: appSpacing.xl,
    backgroundColor: appColors.background,
  },
  settingsContainer: {
    flexGrow: 1,
    gap: modelSettingsPageGap,
    backgroundColor: appColors.background,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.pageTitle,
    fontWeight: '700',
    marginTop: appSpacing.lg,
  },
  introduction: { color: appColors.secondary, fontSize: appFontSizes.headline },
  error: { color: appColors.danger },
});

export function canShowRemoteSelectionSummary(
  options: readonly ProviderSelectionOption[],
) {
  return options.some(
    option =>
      option.privacyBoundary !== 'on-device' &&
      option.provider.id !== APPLE_PCC_PROVIDER_ID &&
      !option.catalogGroup,
  );
}
