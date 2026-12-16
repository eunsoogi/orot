import { StyleSheet } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { providerCatalogContentInset } from '../layout/providerSettingsPresentation';

export const liveToolsConsentStatusStyles = StyleSheet.create({
  group: {
    gap: appSpacing.sm,
    paddingHorizontal: providerCatalogContentInset,
    paddingTop: appSpacing.sm,
    paddingBottom: providerCatalogContentInset,
  },
  loading: { minHeight: 96 },
  label: { fontWeight: '600' },
});
