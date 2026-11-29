import { StyleSheet } from 'react-native';

export const styles = StyleSheet.create({
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: 12,
  },
  title: { flexShrink: 1 },
  sections: { gap: 26, minWidth: 0 },
  section: { gap: 8, minWidth: 0 },
  sectionTitle: { fontSize: 21, fontWeight: '700' },
  importRow: { flexDirection: 'row', gap: 8 },
  importStack: { flexDirection: 'column' },
});
