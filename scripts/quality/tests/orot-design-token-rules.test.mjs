import { invalid, runRule } from './orot-design-rule-tester.mjs';

runRule('no-direct-app-color-palettes', {
  valid: [
    "import { appColors, useResolvedAppColors } from '../layout/appColors';",
    "import { resolveAppColors, type ResolvedAppColors } from '../../layout/appColors';",
    'const palette = useResolvedAppColors();\nconst text = palette.text;',
    "import * as C from '../layout/appColors'; const colors = C['appColors'];",
    "import * as C from '../layout/appColors'; function lookup(C, key) { return C[key]; }",
    "import * as C from '../layout/appColors'; function values(Object) { return Object.values(C); }",
    "import * as C from '../layout/unrelated'; const values = Object.values(C);",
    'const colors = useResolvedAppColors(); const values = Object.values(colors);',
    "const { appColors: C } = require('../layout/appColors'); const p = C[key];",
    "let C = require('../layout/appColors'); C = other; const p = C[key];",
  ],
  invalid: [
    invalid("import { appColorPalettes } from '../layout/appColors';", 'direct'),
    invalid("import { appColorPalettes as palettes } from '../../layout/appColors';", 'direct'),
    invalid('const p = appColorsModule.appColorPalettes.dark;', 'direct'),
    invalid("const { appColorPalettes } = require('../layout/appColors');", 'direct'),
    invalid("import * as C from '../layout/appColors'; const p = C[key];", 'direct'),
    invalid("const C = require('../layout/appColors'); const p = C[key];", 'direct'),
    invalid("import * as C from '../layout/appColors'; const p = Object.values(C);", 'direct'),
    invalid("const p = Object.values(require('../layout/appColors'));", 'direct'),
  ],
});

runRule('no-raw-font-size', {
  valid: [
    'StyleSheet.create({ body: { ...appTypography.body }, custom: { fontSize: appFontSizes.headline, lineHeight: appLineHeights.headline } });',
    '<Text style={[styles.t, { fontSize: Math.min(32, size * 0.21) }]} />;',
    'const x = width >= 10 * fontSize ? 10 : 0;',
    'const label = { fontSize: COMPACT_APP_SYMBOL_POINT_SIZE + 2, lineHeight: 11 * fontScale };',
    'function label(Number) { return { fontSize: Number(12) }; }',
  ],
  invalid: [
    invalid('StyleSheet.create({ title: { fontSize: 16, lineHeight: 24 } });', 'raw', 2),
    invalid('<AppText style={[styles.base, { fontSize: 15 }]} />;', 'raw'),
    invalid('StyleSheet.create({ title: { fontSize: 14 + 2 } });', 'raw'),
    invalid('<SvgText fontSize={11} />;', 'raw'),
    invalid('<SvgText fontSize={Number(12)} />;', 'raw'),
    invalid('<SvgText fontSize={`1${2}`} />;', 'raw'),
    invalid('StyleSheet.create({ title: { fontSize: 16 as number } });', 'raw'),
    invalid('<AppText style={{ fontSize: compact ? 15 : appFontSizes.body }} />;', 'raw'),
  ],
});

runRule('no-raw-border-radius', {
  valid: [
    'StyleSheet.create({ card: { borderRadius: appRadii.xl }, reset: { borderRadius: 0 }, pill: { borderRadius: appRadii.full } });',
    '<View style={{ width: size, height: size, borderRadius: size / 2 }} />;',
    'const mark = { borderRadius: size * 0.28, borderTopLeftRadius: ROOT_TAB_TOUCH_TARGET_HEIGHT / 2 };',
    'const zero = { borderRadius: Number(0) };',
  ],
  invalid: [
    invalid('StyleSheet.create({ card: { borderRadius: 16 } });', 'raw'),
    invalid('<View style={[styles.s, { borderTopLeftRadius: 12 }]} />;', 'raw'),
    invalid('<View style={{ borderRadius: Number(6) * 2 }} />;', 'raw'),
    invalid(
      'StyleSheet.create({ chip: { borderBottomEndRadius: 6, borderRadius: 99 } });',
      'raw',
      2,
    ),
  ],
});

runRule('no-raw-spacing', {
  valid: [
    'StyleSheet.create({ box: { padding: appSpacing.lg, gap: appSpacing.md, paddingTop: 0 }, negate: { marginHorizontal: -appSpacing.xl } });',
    '<View style={[styles.inset, { paddingBottom: bottom + appSpacing.xl }]} />;',
    "StyleSheet.create({ abs: { position: 'absolute', top: -12, bottom: -16 } });",
    'StyleSheet.create({ rule: { marginTop: StyleSheet.hairlineWidth, paddingBottom: appSpacing.xxxl + appSpacing.lg } });',
    '<View style={{ padding: wide ? appSpacing.xxl : 0 }} />;',
    '<View style={{ padding: `10%`, margin: `${ratio}%`, gap: Number(appSpacing.md) }} />;',
  ],
  invalid: [
    invalid('StyleSheet.create({ row: { gap: 12, paddingHorizontal: 16 } });', 'raw', 2),
    invalid('StyleSheet.create({ hdr: { marginHorizontal: -20 } });', 'raw'),
    invalid('<View style={{ marginTop: 8 }} />;', 'raw'),
    invalid('<View style={{ marginTop: `12`, gap: Number(12) }} />;', 'raw', 2),
    invalid('StyleSheet.create({ grid: { columnGap: 4 * 2 } });', 'raw'),
    invalid('<View style={{ padding: wide ? 24 : 12 }} />;', 'raw', 2),
    invalid('const row = { gap: (inset ?? 8) satisfies number };', 'raw'),
  ],
});
