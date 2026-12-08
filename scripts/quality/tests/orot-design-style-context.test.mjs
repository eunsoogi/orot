import { invalid, runRule } from './orot-design-rule-tester.mjs';

// Numbers in objects that are not styles, such as sort orders, counts, or limits, stay allowed.
// An object is a style when every key is a style property, or when it sits in StyleSheet.create,
// a style JSX prop, or a value typed as a style.
runRule('no-raw-spacing', {
  valid: [
    'const rank = { takeaway: 0, change: 1, similar: 2, gap: 3, observation: 4, follow_up: 5 };',
    'const limits = { padding: 12, retries: 3 };',
    'const config = { gap: 8, label: "a" };',
    'const insets = { [side]: 12, gap: 8 };',
  ],
  invalid: [
    invalid('const s = { gap: 12 };', 'raw'),
    // Style helpers outside StyleSheet.create stay covered.
    invalid(
      'export function cardStyle(compact) { return { padding: compact ? 8 : 12 }; }',
      'raw',
      2,
    ),
    invalid(
      'export const rowStyle = (selected) => ({ paddingHorizontal: 16, opacity: selected ? 1 : 0.5 });',
      'raw',
    ),
    invalid(
      'export const layout = { compact: { padding: 8 }, regular: { padding: 12 } };',
      'raw',
      2,
    ),
    invalid('StyleSheet.create({ a: { padding: 12, customKey: 1 } });', 'raw'),
    invalid('<View style={{ padding: 12, testOnly: true }} />;', 'raw'),
    invalid('<View contentContainerStyle={[s.a, { paddingTop: 16, flagged: 1 }]} />;', 'raw'),
    invalid('const s: ViewStyle & { extra: number } = { padding: 12, extra: 1 };', 'raw'),
    invalid('const s = { padding: 12, extra: 1 } satisfies ViewStyle & { extra: number };', 'raw'),
    invalid('const s = useAnimatedStyle(() => ({ padding: 12, opacity: v.value }));', 'raw'),
  ],
});

runRule('no-raw-font-size', {
  valid: ['const thresholds = { fontSize: 16, maxLines: 3 };'],
  invalid: [
    invalid('StyleSheet.create({ t: { fontSize: 16, numberOfLinesHint: 2 } });', 'raw'),
    invalid('const t = { fontSize: 16, lineHeight: 24 };', 'raw', 2),
  ],
});

runRule('no-raw-border-radius', {
  valid: ['const geometry = { borderRadius: 12, segments: 4 };'],
  invalid: [invalid('const card = { borderRadius: 12, overflow: "hidden" };', 'raw')],
});
