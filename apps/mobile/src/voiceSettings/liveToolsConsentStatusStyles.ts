import { StyleSheet } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { liveVoiceSelectBoxInset } from './LiveVoiceCatalogSelect';

export const liveToolsConsentStatusStyles = StyleSheet.create({
  group: {
    gap: appSpacing.sm,
    paddingHorizontal: liveVoiceSelectBoxInset,
    paddingBottom: appSpacing.sm,
  },
  loading: { minHeight: 96 },
  label: { fontWeight: '600' },
});
