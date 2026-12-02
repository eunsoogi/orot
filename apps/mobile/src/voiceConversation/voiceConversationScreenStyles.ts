import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';

/** Shared visual spacing and button styles for the voice call surface. */
export const voiceConversationScreenStyles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 24 },
  identity: { alignSelf: 'center', maxWidth: '100%' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 20 },
  status: { color: appColors.text, textAlign: 'center' },
  note: { fontSize: 14, color: appColors.secondary, textAlign: 'center' },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 20,
  },
  button: {
    minHeight: 76,
    minWidth: 92,
    maxWidth: 160,
    gap: 8,
    borderRadius: 38,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
  },
  callAction: { minWidth: 100, maxWidth: 160, alignItems: 'center', gap: 10 },
  controlDisc: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
  },
  label: { color: appColors.text, textAlign: 'center' },
  end: { backgroundColor: appColors.dangerAction },
});
