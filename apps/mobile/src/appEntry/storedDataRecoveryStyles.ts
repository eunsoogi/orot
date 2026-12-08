import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';

/** Layout of the stored-records recovery screen. */
export const storedDataRecoveryStyles = StyleSheet.create({
  surface: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  group: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 16 },
  section: { gap: 8 },
  title: { fontSize: 20, fontWeight: '600' },
  heading: { fontSize: 15, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, color: appColors.secondary },
  warningBox: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: appColors.warningSurface,
  },
  warning: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    color: appColors.warning,
  },
  code: { textAlign: 'center', fontSize: 13, color: appColors.secondary },
});
