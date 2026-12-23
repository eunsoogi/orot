import { invalid, runRule } from './orot-design-rule-tester.mjs';

runRule('no-raw-rn-text', {
  valid: [
    "import { AppText as Text } from '../layout/AppText';",
    "import type { TextProps, TextStyle } from 'react-native';",
    "import { type TextProps, View } from 'react-native';",
    "import { Text as SvgText } from 'react-native-svg';",
    "import { Animated } from 'react-native';\n<Animated.Text />;",
  ],
  invalid: [
    invalid("import { Text, View } from 'react-native';", 'raw'),
    invalid("import { Text as RNText } from 'react-native';", 'raw'),
    invalid("const { Text } = require('react-native');", 'raw'),
    invalid("import * as RN from 'react-native';\n<RN.Text />;", 'raw'),
  ],
});

runRule('no-raw-rn-text-input', {
  valid: [
    "import { PillTextInput } from '../layout/PillTextInput';",
    "import type { TextInput, TextInputProps } from 'react-native';",
    "import { type TextInput, View } from 'react-native';",
    "import { TextInput } from 'custom-inputs';",
  ],
  invalid: [
    invalid("import { TextInput, View } from 'react-native';", 'raw'),
    invalid("import { TextInput as RNInput } from 'react-native';", 'raw'),
    invalid("const { TextInput } = require('react-native');", 'raw'),
    invalid("import * as RN from 'react-native';\n<RN.TextInput />;", 'raw'),
  ],
});

runRule('no-dynamic-type-clamping', {
  valid: [
    '<AppText allowFontScaling>본문</AppText>;',
    '<AppText maxFontSizeMultiplier={2}>제목</AppText>;',
    '<AppText maxFontSizeMultiplier={fixedLiveLayout ? 2 : undefined}>상태</AppText>;',
    '<Text allowFontScaling={props.allowFontScaling} maxFontSizeMultiplier={props.maxFontSizeMultiplier} />;',
    '<AppText maxFontSizeMultiplier={undefined} adjustsFontSizeToFit />;',
  ],
  invalid: [
    invalid('<AppText allowFontScaling={false}>본문</AppText>;', 'clamp'),
    invalid('<AppText maxFontSizeMultiplier={1.5}>본문</AppText>;', 'clamp'),
    invalid('<AppText maxFontSizeMultiplier={maxScale}>안내</AppText>;', 'clamp'),
    invalid('<AppText maxFontSizeMultiplier={compact ? 1.2 : undefined} />;', 'clamp'),
    invalid('<AppText allowFontScaling={!true} />;', 'clamp'),
  ],
});

runRule('no-raw-rn-button', {
  valid: [
    '<AppButton variant="secondary" title="재시도" onPress={onRetry} />;',
    '<AppButton variant="list" trailingContent={<AppSymbol name="chevron.right" color={appColors.secondary} />} title="항목" />;',
    "import type { ButtonProps } from 'react-native';",
    "import { Pressable } from 'react-native';",
    "const { Pressable } = require('react-native');\nimport * as RN from 'react-native';\n<RN.Pressable accessibilityRole=\"button\" />;",
    "import * as Svg from 'react-native-svg';\n<Svg.Button />;",
  ],
  invalid: [
    invalid("import { Button } from 'react-native';", 'raw'),
    invalid("import { TouchableOpacity as Tap } from 'react-native';", 'raw'),
    invalid(
      "const { TouchableHighlight, Button: NativeButton } = require('react-native');",
      'raw',
      2,
    ),
    invalid(
      "import * as RN from 'react-native';\n<RN.TouchableOpacity onPress={onPress} />;",
      'raw',
    ),
    invalid('const RN = require(\'react-native\');\n<RN.Button title="확인" />;', 'raw'),
    invalid("import { TouchableOpacity } from 'react-native';", 'raw'),
    invalid('<AppButton title="확인" color={appColors.primary} onPress={onConfirm} />;', 'raw'),
  ],
});

runRule('require-pressable-accessibility-role', {
  valid: [
    '<Pressable accessibilityRole="button" onPress={onPress}><AppText>실행</AppText></Pressable>;',
    '<Pressable accessible={false} onPress={onOpen}><Image accessibilityRole="image" /></Pressable>;',
    '<Pressable {...props} onPress={onPress} />;',
    '<Pressable role="checkbox" onPress={onPress} />;',
    '<Pressable accessibilityElementsHidden onPress={onPress} />;',
  ],
  invalid: [
    invalid('<Pressable onPress={onPress}><AppText>저장</AppText></Pressable>;', 'role'),
    invalid('<Pressable accessible onPress={onPress} />;', 'role'),
    invalid('<Pressable accessibilityElementsHidden={false} onPress={onPress} />;', 'role'),
  ],
});
