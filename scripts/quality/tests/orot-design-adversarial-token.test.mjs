// Boundary cases from the token rule QA review, kept as regression tests.
import { resolve } from 'node:path';
import { invalid, mobileRoot, runRule } from './orot-design-rule-tester.mjs';

const sheet = (style) => `StyleSheet.create({ a: { ${style} } });`;
// Angle-bracket assertions such as `<number>16` only parse outside JSX files.
const inTs = (item) => ({ ...item, filename: resolve(mobileRoot, 'src/fixture.ts') });

runRule('no-direct-app-color-palettes', {
  valid: [
    `import {
      appColors,
      resolveAppColors,
      useResolvedAppColors,
      type ResolvedAppColors,
      type AppColorToken,
    } from '../layout/appColors';
    export function Comp(p: ResolvedAppColors, k: AppColorToken) {
      const c = useResolvedAppColors();
      const d = resolveAppColors('dark');
      return [appColors.text, c[k], d.surface, p.background];
    }`,
    "export { appColors, resolveAppColors } from '../layout/appColors';",
    "export * from '../layout/appSpacing';",
    "import * as C from '../layout/appColors';\nexport type T = typeof C.appColors;",
    "import * as C from '../layout/appColors'; const { [key]: p } = C;",
  ],
  invalid: [
    invalid("import { appColorPalettes } from '../layout/appColors';", 'direct'),
    invalid("import { appColorPalettes as p } from '../../layout/appColors';", 'direct'),
    invalid("import type { appColorPalettes } from '../layout/appColors';", 'direct'),
    invalid("import { type appColorPalettes } from '../layout/appColors';", 'direct'),
    invalid(
      "import * as C from '../layout/appColors'; const x = C.appColorPalettes.dark;",
      'direct',
    ),
    invalid("const x = require('../layout/appColors').appColorPalettes;", 'direct'),
    invalid("const { appColorPalettes } = require('../layout/appColors');", 'direct'),
    invalid("const { appColorPalettes: p } = require('../layout/appColors');", 'direct'),
    // QA D3: type queries through a namespace import or an import type.
    invalid(
      "import * as C from '../layout/appColors'; export type P = typeof C.appColorPalettes;",
      'direct',
    ),
    invalid("export type P = typeof import('../layout/appColors').appColorPalettes;", 'direct'),
    // QA D2: computed string access.
    invalid("import * as C from '../layout/appColors'; const p = C['appColorPalettes'];", 'direct'),
    invalid("const p = require('../layout/appColors')['appColorPalettes'];", 'direct'),
    invalid("import * as C from '../layout/appColors'; const p = C[`appColorPalettes`];", 'direct'),
    // QA D1: re-exports that would let another module hand the palettes out.
    invalid("export { appColorPalettes } from '../layout/appColors';", 'direct'),
    invalid("export { appColorPalettes as palettes } from '../layout/appColors';", 'direct'),
    invalid("export * from '../layout/appColors';", 'direct'),
    invalid("export * as colors from './appColors';", 'direct'),
    // QA E4: static computed keys in destructuring.
    invalid(
      "import * as C from '../layout/appColors'; const { [`appColorPalettes`]: p } = C;",
      'direct',
    ),
    invalid(
      "import * as C from '../layout/appColors'; const { ['appColorPalettes']: p } = C;",
      'direct',
    ),
  ],
});

runRule('no-raw-font-size', {
  valid: [
    `StyleSheet.create({
      a: { ...appTypography.body },
      b: { fontSize: appFontSizes.headline, lineHeight: appLineHeights.headline },
    });`,
    'const c = { fontSize: COMPACT_APP_SYMBOL_POINT_SIZE + 2 };',
    'const d = { fontSize: Math.min(32, size * 0.21) };',
    'const e = { lineHeight: 11 * fontScale };',
    'const f = { lineHeight: (flattened?.fontSize ?? 16) * 1.5 };',
    'const g = { fontSize: appFontSizes.body + 4 };',
    'const x = width >= 10 * fontSize ? 10 : 0;',
  ],
  invalid: [
    invalid('StyleSheet.create({ t: { fontSize: 16, lineHeight: 24 } });', 'raw', 2),
    invalid('<AppText style={{ fontSize: 14 }} />;', 'raw'),
    invalid('<AppText style={[styles.base, { lineHeight: 20 }]} />;', 'raw'),
    invalid('<AppText style={cond ? { fontSize: 15 } : undefined} />;', 'raw'),
    invalid('<AppText style={cond && { lineHeight: 22 }} />;', 'raw'),
    invalid(
      "import type { TextStyle } from 'react-native'; const s: TextStyle = { fontSize: 13 };",
      'raw',
    ),
    invalid(
      "import type { TextStyle } from 'react-native'; const s = { fontSize: 13 } satisfies TextStyle;",
      'raw',
    ),
    invalid('<SvgText fontSize={11} lineHeight={16} />;', 'raw', 2),
    invalid(sheet('fontSize: 14 + 2'), 'raw'),
    invalid(sheet('lineHeight: 18 * 1.2'), 'raw'),
    invalid(sheet('fontSize: +16'), 'raw'),
    invalid(sheet('fontSize: (16)'), 'raw'),
    invalid(sheet('fontSize: 14.5'), 'raw'),
    invalid(sheet('fontSize: 0, lineHeight: 0'), 'raw', 2),
    // QA D4: literals wrapped in TypeScript assertions.
    invalid(sheet('fontSize: 16 as const'), 'raw'),
    invalid(sheet('fontSize: (16 as const)'), 'raw'),
    invalid(sheet('fontSize: 16 satisfies number'), 'raw'),
    invalid(sheet('lineHeight: 24 as number'), 'raw'),
    invalid(
      'StyleSheet.create({ g: { fontSize: 16, padding: 12, borderRadius: 8 } as const });',
      'raw',
    ),
    // QA E1/E3: angle-bracket assertions and sequence expressions keep the literal.
    inTs(invalid(sheet('fontSize: <number>16'), 'raw')),
    inTs(invalid(sheet('lineHeight: <const>24'), 'raw')),
    invalid(sheet('fontSize: (0, 16)'), 'raw'),
    // QA E2: static computed keys.
    invalid(sheet("['fontSize']: 16"), 'raw'),
  ],
});

const RADII = [
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'borderTopStartRadius',
  'borderTopEndRadius',
  'borderBottomStartRadius',
  'borderBottomEndRadius',
];

runRule('no-raw-border-radius', {
  valid: [
    `StyleSheet.create({
      a: { borderRadius: 0, borderTopLeftRadius: 0 },
      b: { borderRadius: appRadii.md, borderBottomRightRadius: appRadii.full },
    });`,
    'const c = { borderRadius: size / 2 };',
    'const d = { borderRadius: size * 0.28 };',
    'const e = { borderRadius: ROOT_TAB_TOUCH_TARGET_HEIGHT / 2 };',
    'const f = { borderRadius: 0 as const };',
  ],
  invalid: [
    ...RADII.map((prop) => invalid(sheet(`${prop}: 12`), 'raw')),
    invalid('<View style={{ borderRadius: 12 }} />;', 'raw'),
    invalid('<View style={[s.a, { borderTopRightRadius: 8 }]} />;', 'raw'),
    invalid('<View style={c ? { borderBottomLeftRadius: 6 } : undefined} />;', 'raw'),
    invalid('<View style={c && { borderBottomEndRadius: 4 }} />;', 'raw'),
    invalid('const s: ViewStyle = { borderRadius: 16 };', 'raw'),
    invalid(sheet('borderRadius: 8 + 4'), 'raw'),
    invalid(sheet('borderRadius: 16 / 2'), 'raw'),
    invalid(sheet('borderRadius: +12'), 'raw'),
    invalid(sheet('borderRadius: (12)'), 'raw'),
    invalid(sheet('borderRadius: 12 as const'), 'raw'),
    invalid(sheet('borderTopLeftRadius: 12 satisfies number'), 'raw'),
    inTs(invalid(sheet('borderRadius: <number>12'), 'raw')),
    invalid(sheet('borderRadius: (fn(), 12)'), 'raw'),
    invalid(sheet('[`borderRadius`]: 12'), 'raw'),
  ],
});

const SPACING = [
  'padding',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingHorizontal',
  'paddingVertical',
  'paddingStart',
  'paddingEnd',
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginHorizontal',
  'marginVertical',
  'marginStart',
  'marginEnd',
  'gap',
  'rowGap',
  'columnGap',
];

runRule('no-raw-spacing', {
  valid: [
    `StyleSheet.create({
      a: { padding: 0, marginTop: 0, gap: appSpacing.md, marginBottom: StyleSheet.hairlineWidth },
      b: { marginHorizontal: -appSpacing.xl, paddingHorizontal: hubSpacing.horizontal },
      c: { paddingBottom: appSpacing.xxxl + appSpacing.lg },
      d: { position: 'absolute', top: -12, bottom: -16, left: 8, right: 4 },
    });`,
    'const e = { paddingBottom: bottom + appSpacing.xl, marginLeft: -connectorWidth / 2 };',
    // Dynamic keys stay out of scope.
    'const f = { [key]: 12, [`${side}Padding`]: 8 };',
    'const g = { padding: (12, appSpacing.md) };',
  ],
  invalid: [
    ...SPACING.map((prop) => invalid(sheet(`${prop}: 12`), 'raw')),
    invalid(sheet('marginHorizontal: -20, marginLeft: -1.5'), 'raw', 2),
    invalid(sheet('padding: 8 + 4, gap: -(10 + 2), marginTop: +8, rowGap: (12)'), 'raw', 4),
    invalid('<View style={{ padding: 12 }} />;', 'raw'),
    invalid('<View style={[s.a, { marginTop: 8 }]} />;', 'raw'),
    invalid('<View style={c ? { gap: 4 } : undefined} />;', 'raw'),
    invalid('<View style={c && { columnGap: 6 }} />;', 'raw'),
    invalid('const s: ViewStyle = { paddingHorizontal: 16 };', 'raw'),
    invalid(sheet('padding: 12 as const'), 'raw'),
    invalid(sheet('gap: 8 satisfies number'), 'raw'),
    invalid(sheet('marginTop: -(12 as const)'), 'raw'),
    invalid(sheet("['padding']: 12"), 'raw'),
    invalid(sheet('[`marginTop`]: 8'), 'raw'),
    inTs(invalid(sheet('gap: <number>8'), 'raw')),
    invalid(sheet('padding: (0, 12)'), 'raw'),
  ],
});
