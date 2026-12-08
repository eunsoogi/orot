import { invalid, runRule } from './orot-design-rule-tester.mjs';

runRule('no-raw-color-literals', {
  valid: [
    "StyleSheet.create({ box: { backgroundColor: appColors.surface, shadowColor: '#000000', borderColor: 'transparent' } });",
    "const s = StyleSheet.create({ card: { shadowColor: '#000' } });",
    "<View style={{ backgroundColor: Platform.OS === 'ios' ? PlatformColor('systemBackgroundColor') : appColors.surface }} />;",
    '<Path fill="none" stroke={appColors.primaryText} />;',
    '<Path fill="currentColor" />;',
    // Named colors only count in a color or style slot.
    "const label = 'white'; const title = 'Orange juice';",
    "import type { X } from 'red';",
  ],
  invalid: [
    invalid("StyleSheet.create({ text: { color: '#191f28' } });", 'raw'),
    invalid("<View style={[styles.row, { backgroundColor: 'rgba(0,0,0,0.4)' }]} />;", 'raw'),
    invalid('<AppSymbol name="xmark" color="#fff" />;', 'raw'),
    invalid("<View style={{ backgroundColor: 'white' }} />;", 'raw'),
    invalid("DynamicColorIOS({ light: '#dae8fb', dark: '#252525' });", 'raw', 2),
    invalid("function AppProgress({ color = '#999999' }) { return color; }", 'raw'),
    invalid('<Stop offset="0" stopColor="white" />;', 'raw'),
    invalid("const palette = { awake: '#bc375d' };", 'raw'),
    invalid("StyleSheet.create({ card: { shadowColor: '#333333' } });", 'raw'),
    invalid('const glow = `rgba(${r}, 0, 0, 0.3)`;', 'raw'),
  ],
});

runRule('no-low-contrast-text-color', {
  valid: [
    'StyleSheet.create({ link: { color: appColors.primaryText }, bg: { backgroundColor: appColors.primary }, border: { borderColor: appColors.border } });',
    '<AppSymbol name="pills.fill" color={appColors.primaryAction} />;',
    'StyleSheet.create({ cta: { backgroundColor: appColors.primaryAction, color: appColors.onPrimary } });',
    '<ActivityIndicator color={appColors.primary} />;',
    'const featureIcons = { visit: { color: appColors.green } };',
    '<AppText style={{ color: appColors.secondary }}>a</AppText>;',
  ],
  invalid: [
    invalid('StyleSheet.create({ link: { color: appColors.primary } });', 'low'),
    invalid('<AppText style={[styles.t, { color: appColors.green }]}>a</AppText>;', 'low'),
    invalid('<TextInput placeholderTextColor={appColors.border} />;', 'low'),
    invalid(
      'StyleSheet.create({ bad: { backgroundColor: appColors.surface, color: appColors.onPrimary } });',
      'low',
    ),
    invalid(
      'StyleSheet.create({ bad: { backgroundColor: appColors.greenSoft, color: appColors.onPrimary } });',
      'low',
    ),
    invalid(
      'StyleSheet.create({ bad: { backgroundColor: appColors.pinkSoft, color: appColors.onDanger } });',
      'low',
    ),
    invalid(
      'StyleSheet.create({ bad: { backgroundColor: appColors.purpleSoft, color: appColors.onPrimary } });',
      'low',
    ),
    invalid(
      'StyleSheet.create({ bad: { backgroundColor: appColors.warningSurface, color: appColors.onDanger } });',
      'low',
    ),
    invalid(
      "import { AppText as Label } from './AppText';\n<Label style={{ color: appColors.purple }} />;",
      'low',
    ),
    invalid(
      '<Text style={[styles.badge, kindColors[kind]]} />;\nconst kindColors = { procedure: { color: appColors.purple } };',
      'low',
    ),
    invalid('const title: TextStyle = { color: appColors.dangerAction };', 'low'),
  ],
});
