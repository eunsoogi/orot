// Boundary cases from the design rule QA review, kept as regression tests for the color rules.
import { invalid, runRule } from './orot-design-rule-tester.mjs';

const sheet = (style) => `StyleSheet.create({ t: { ${style} } });`;

runRule('no-raw-color-literals', {
  valid: [
    `StyleSheet.create({
      a: { backgroundColor: 'transparent', borderColor: 'TRANSPARENT', shadowColor: '#000' },
      b: { shadowColor: '#000000', color: appColors.text },
    });`,
    "const p = PlatformColor('systemBackgroundColor');",
    '<Path fill="none" stroke="currentColor" />;',
    '<Path fill="NONE" stroke="CURRENTCOLOR" />;',
    "const label = 'white';\nconst title = 'red';",
    '<AppButton title="blue" accessibilityLabel="green" testID="black" />;',
    "function Label({ title = 'red' }) { return title; }",
  ],
  invalid: [
    ...['#abc', '#ABCD', '#1a2B3c', '#11223344', '#AABBCCDD'].map((hex) =>
      invalid(sheet(`color: '${hex}'`), 'raw'),
    ),
    ...['rgb(1, 2, 3)', 'RGBA(1, 2, 3, 0.5)', 'hsl(120, 50%, 50%)', 'HSLA(120, 50%, 50%, 0.4)'].map(
      (fn) => invalid(`<View style={{ backgroundColor: '${fn}' }} />;`, 'raw'),
    ),
    ...['white', 'BLACK', 'Red', 'rebeccapurple', 'CornflowerBlue', 'darkslategray'].map((name) =>
      invalid(sheet(`borderColor: '${name}'`), 'raw'),
    ),
    invalid(sheet('color: `#fff`'), 'raw'),
    invalid('<View style={{ backgroundColor: `rgba(0,0,0,0.4)` }} />;', 'raw'),
    invalid('<Stop stopColor={`white`} />;', 'raw'),
    invalid("const c = DynamicColorIOS({ light: '#ffffff', dark: '#000000' });", 'raw', 2),
    invalid('<Path fill="#123456" stroke="red" />;', 'raw', 2),
    invalid('<Stop offset="0" stopColor="#ff00aa" />;', 'raw'),
    invalid(
      "function Foo({ color = '#fff', backgroundColor = 'red', tintColor = 'rgb(0,0,0)' }) { return [color, backgroundColor, tintColor]; }",
      'raw',
      3,
    ),
    invalid("const f = (borderColor = '#123456') => borderColor;", 'raw'),
    invalid("function Icon({ fill = '#123456' }) { return fill; }", 'raw'),
    // QA C1: named colors as defaults for SVG color slots without "color" in the name.
    invalid("function Icon({ fill = 'red' }) { return fill; }", 'raw'),
    invalid(
      "function Icon({ stroke = 'white', stopColor = 'Black' }) { return [stroke, stopColor]; }",
      'raw',
      2,
    ),
    invalid(
      "<View style={[styles.a, ok && { backgroundColor: '#eee' }, cond ? { borderColor: 'red' } : styles.b]} />;",
      'raw',
      2,
    ),
    invalid(sheet("shadowColor: '#111111'"), 'raw'),
    invalid(sheet("shadowColor: 'black'"), 'raw'),
  ],
});

const LOW_TEXT = [
  'primary',
  'primaryAction',
  'dangerAction',
  'green',
  'pink',
  'purple',
  'background',
  'surface',
  'overviewWidgetSurface',
  'primarySoft',
  'greenSoft',
  'pinkSoft',
  'purpleSoft',
  'warningSurface',
  'dangerSurface',
  'border',
];
// QA B1: inverse text is only valid on its own action fill.
const NOT_PRIMARY_FILL = [
  'background',
  'surface',
  'overviewWidgetSurface',
  'primary',
  'primarySoft',
  'dangerSurface',
  'warningSurface',
  'greenSoft',
  'pinkSoft',
  'purpleSoft',
  'border',
  'green',
  'text',
];
const onFill = (background, text) =>
  sheet(`backgroundColor: appColors.${background}, color: appColors.${text}`);

runRule('no-low-contrast-text-color', {
  valid: [
    `StyleSheet.create({
      p: { backgroundColor: appColors.primaryAction, color: appColors.onPrimary },
      d: { backgroundColor: appColors.dangerAction, color: appColors.onDanger },
    });`,
    `StyleSheet.create({
      t: { color: appColors.text },
      s: { color: appColors.secondary },
      p: { color: appColors.primaryText },
      w: { color: appColors.warning },
      d: { color: appColors.danger },
      box: { backgroundColor: appColors.primary, borderColor: appColors.pink, borderTopColor: appColors.green },
    });`,
    '<AppSymbol name="heart" color={appColors.pink} />;',
    '<ActivityIndicator color={appColors.primary} />;',
    '<AppProgress color={appColors.green} />;',
    '<Path fill={appColors.purple} stroke={appColors.primary} />;',
    "const meta = [{ icon: 'heart', color: appColors.pink }, { icon: 'leaf', color: appColors.green }];",
    // Without a known background the inverse token is not judged.
    '<AppText style={{ color: appColors.onPrimary }}>a</AppText>;',
  ],
  invalid: [
    ...LOW_TEXT.map((token) => invalid(sheet(`color: appColors.${token}`), 'low')),
    ...NOT_PRIMARY_FILL.map((background) => invalid(onFill(background, 'onPrimary'), 'low')),
    ...NOT_PRIMARY_FILL.map((background) => invalid(onFill(background, 'onDanger'), 'low')),
    invalid(onFill('dangerAction', 'onPrimary'), 'low'),
    invalid(onFill('primaryAction', 'onDanger'), 'low'),
    invalid('<AppText style={{ color: appColors.primary }}>x</AppText>;', 'low'),
    invalid('<Text style={[styles.t, { color: appColors.pink }]}>x</Text>;', 'low'),
    invalid(
      '<Animated.Text style={ok ? { color: appColors.purple } : styles.t}>x</Animated.Text>;',
      'low',
    ),
    invalid(
      '<TextInput style={[styles.i, active && { color: appColors.green }]} placeholderTextColor={appColors.border} />;',
      'low',
      2,
    ),
    invalid('<TextInput placeholderTextColor={appColors.primary} />;', 'low'),
    invalid('const s: TextStyle = { color: appColors.primary };', 'low'),
    invalid('const s = { color: appColors.dangerAction } satisfies TextStyle;', 'low'),
    invalid(
      `const kindColors = {
        a: { color: appColors.purple, backgroundColor: appColors.purpleSoft },
        b: { color: appColors.green, backgroundColor: appColors.greenSoft },
      };
      <AppText style={[styles.badge, kindColors[kind]]}>x</AppText>;`,
      'low',
      2,
    ),
  ],
});
