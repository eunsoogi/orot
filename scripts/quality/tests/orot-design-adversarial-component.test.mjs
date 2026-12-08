// Boundary cases from the design rule QA review, kept as regression tests for the component rules.
import { invalid, runRule } from './orot-design-rule-tester.mjs';

const RAW_BUTTONS = [
  'Button',
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
];

runRule('no-raw-rn-text', {
  valid: [
    `import type { Text, TextProps, TextStyle } from 'react-native';
    import { Animated, type TextProps as TP } from 'react-native';
    import { Text as SvgText } from 'react-native-svg';
    import { AppText as Text } from '../layout/AppText';
    <Animated.Text />;
    <SvgText />;
    <Text />;`,
    "const { View } = require('react-native');\nconst V = require('react-native').View;",
    "import * as Svg from 'react-native-svg';\n<Svg.Text />;",
  ],
  invalid: [
    invalid("import { Text } from 'react-native';", 'raw'),
    invalid("import { Text as RNText } from 'react-native';", 'raw'),
    invalid("const { Text } = require('react-native');", 'raw'),
    // QA B2: member access on the required module.
    invalid("const RNText = require('react-native').Text;", 'raw'),
    invalid("const RN = require('react-native');\nconst T = RN.Text;", 'raw'),
    invalid("import * as RN from 'react-native'; <RN.Text>hi</RN.Text>;", 'raw'),
  ],
});

runRule('no-raw-rn-button', {
  valid: [
    `import type { ButtonProps, TouchableOpacityProps } from 'react-native';
    import { type Button, Pressable } from 'react-native';
    import { Button as LocalBtn } from './LocalButton';
    <AppButton title="Save" variant="primary" onPress={fn} />;
    <LocalBtn />;`,
    'import * as RN from \'react-native\';\n<RN.Pressable accessibilityRole="button" />;',
    "const { Pressable } = require('react-native');",
  ],
  invalid: [
    ...RAW_BUTTONS.flatMap((name) => [
      invalid(`import { ${name} } from 'react-native';`, 'raw'),
      invalid(`import { ${name} as Btn } from 'react-native';`, 'raw'),
      // QA B3: require destructuring, require member access and namespace JSX.
      invalid(`const { ${name} } = require('react-native');`, 'raw'),
      invalid(`const B = require('react-native').${name};`, 'raw'),
      invalid(`import * as RN from 'react-native'; <RN.${name} />;`, 'raw'),
      invalid(
        `const RN = require('react-native');\n<RN.${name} onPress={fn}></RN.${name}>;`,
        'raw',
      ),
    ]),
    invalid('<AppButton title="Go" color={appColors.primary} onPress={fn} />;', 'raw'),
    invalid('<AppButton title="Go" color="#000" onPress={fn} />;', 'raw'),
  ],
});

runRule('require-pressable-accessibility-role', {
  valid: [
    '<Pressable accessibilityRole="button" onPress={fn} />;',
    '<Pressable role="link" onPress={fn} />;',
    '<Pressable accessibilityRole={computedRole} onPress={fn} />;',
    '<Pressable accessibilityRole={selected ? "radio" : "button"} onPress={fn} />;',
    '<Pressable role={customRole ?? "button"} onPress={fn} />;',
    '<Pressable accessible={false} onPress={fn} />;',
    '<Pressable accessibilityElementsHidden onPress={fn} />;',
    '<Pressable accessibilityElementsHidden={true} onPress={fn} />;',
    '<Pressable {...props} />;',
    '<Pressable onPress={fn} {...rest} />;',
  ],
  invalid: [
    invalid('<Pressable onPress={fn} />;', 'role'),
    invalid('<Pressable accessibilityLabel="Close" onPress={fn} />;', 'role'),
    invalid('<Pressable accessible={true} onPress={fn} />;', 'role'),
    invalid('<Pressable accessibilityElementsHidden={false} onPress={fn} />;', 'role'),
    // QA B4: present but empty roles do not announce anything.
    invalid('<Pressable accessibilityRole={undefined} onPress={fn} />;', 'role'),
    invalid('<Pressable role={undefined} onPress={fn} />;', 'role'),
    invalid('<Pressable accessibilityRole={null} onPress={fn} />;', 'role'),
    invalid('<Pressable accessibilityRole="" onPress={fn} />;', 'role'),
    invalid('<Pressable role={void 0} onPress={fn} />;', 'role'),
    invalid('<Pressable accessibilityRole onPress={fn} />;', 'role'),
    invalid(
      '<Pressable accessibilityRole={onPress ? "button" : undefined} onPress={fn} />;',
      'role',
    ),
    invalid('<Pressable role={interactive && "button"} onPress={fn} />;', 'role'),
  ],
});

runRule('no-dynamic-type-clamping', {
  valid: [
    '<AppText allowFontScaling>a</AppText>;',
    '<AppText allowFontScaling={true}>a</AppText>;',
    '<AppText allowFontScaling={props.allowFontScaling}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={2}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={3.5}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={undefined}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={props.maxFontSizeMultiplier}>a</AppText>;',
    '<AppText adjustsFontSizeToFit minimumFontScale={0.5}>a</AppText>;',
    `function Wrap({ allowFontScaling, maxFontSizeMultiplier }) {
      return <Text allowFontScaling={allowFontScaling} maxFontSizeMultiplier={maxFontSizeMultiplier} />;
    }`,
  ],
  invalid: [
    '<AppText allowFontScaling={false}>a</AppText>;',
    '<AppText allowFontScaling={cond ? false : true}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={1.5}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={1.99}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={0}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={cond ? 1.5 : 2}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={cond ? 2 : 1.5}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={maxScale}>a</AppText>;',
    '<AppText maxFontSizeMultiplier={1 + 1}>a</AppText>;',
  ].map((code) => invalid(code, 'clamp')),
});
