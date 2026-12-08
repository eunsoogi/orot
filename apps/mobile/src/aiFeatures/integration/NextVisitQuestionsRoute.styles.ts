import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';

export const visitQuestionsRouteStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: appColors.background },
  saveNotice: {
    paddingHorizontal: appSpacing.xl,
    paddingBottom: appSpacing.md,
  },
});
