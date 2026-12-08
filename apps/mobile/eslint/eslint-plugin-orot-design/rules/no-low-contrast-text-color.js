'use strict';

const {
  appColorToken,
  attributeExpression,
  isStyleSheetCreate,
  jsxName,
  keyName,
  unwrap,
} = require('../lib/ast');

const SURFACE_TOKENS = [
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
/** Tokens below WCAG AA 4.5:1 as text in a light or dark appearance, with their text replacement. */
const FORBIDDEN = new Map([
  ['primary', 'appColors.primaryText'],
  ['primaryAction', 'appColors.primaryText'],
  ['dangerAction', 'appColors.danger'],
  ['green', 'appColors.text 또는 appColors.secondary'],
  ['pink', 'appColors.text 또는 appColors.secondary'],
  ['purple', 'appColors.text 또는 appColors.secondary'],
  ...SURFACE_TOKENS.map(token => [
    token,
    'appColors.text 또는 appColors.secondary',
  ]),
]);
// onPrimary/onDanger only pass contrast on their filled action backgrounds.
const INVERSE_TOKENS = new Set(['onPrimary', 'onDanger']);
const INVERSE_CONFLICTS = new Set([
  'background',
  'surface',
  'overviewWidgetSurface',
  'primary',
  'primarySoft',
  'greenSoft',
  'pinkSoft',
  'purpleSoft',
  'warningSurface',
  'dangerSurface',
]);
const TEXT_ELEMENTS = new Set([
  'Text',
  'AppText',
  'TextInput',
  'Animated.Text',
]);
const TEXT_TYPES = new Set(['TextStyle']);

function annotationName(node) {
  const annotation = node && node.typeAnnotation;
  const type = annotation && (annotation.typeAnnotation || annotation);
  if (type && type.type === 'TSTypeReference') return keyName(type.typeName);
  return undefined;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow appColors tokens that fail WCAG AA as text foregrounds',
    },
    schema: [],
    messages: {
      low: "전경 텍스트 색상 'appColors.{{token}}'은(는) 라이트/다크 표면에서 WCAG AA(4.5:1) 대비를 충족하지 않거나 비텍스트 전용 토큰입니다. 권장 대체 토큰: '{{replacement}}'.",
    },
  },
  create(context) {
    const textNames = new Set(TEXT_ELEMENTS);
    // Same-file style maps such as `kindColors[kind]` reach text only through a text style prop.
    const styleMaps = new Map();
    const referencedMaps = new Set();
    let styleSheetDepth = 0;

    function report(node, token, replacement) {
      context.report({ node, messageId: 'low', data: { token, replacement } });
    }

    /** Check every `color` entry of a style object literal, including nested objects. */
    function checkStyleObject(object) {
      const value = unwrap(object);
      if (!value) return;
      if (value.type === 'ArrayExpression')
        return value.elements.forEach(checkStyleObject);
      if (value.type === 'ConditionalExpression') {
        checkStyleObject(value.consequent);
        return checkStyleObject(value.alternate);
      }
      if (value.type === 'LogicalExpression')
        return checkStyleObject(value.right);
      if (
        value.type === 'MemberExpression' &&
        value.object.type === 'Identifier'
      )
        referencedMaps.add(value.object.name);
      if (value.type !== 'ObjectExpression') return;
      let background;
      let foreground;
      for (const property of value.properties) {
        if (property.type !== 'Property') continue;
        const key = keyName(property.key);
        if (key === 'backgroundColor')
          background = appColorToken(property.value);
        if (key === 'color') foreground = property;
        if (unwrap(property.value).type === 'ObjectExpression')
          checkStyleObject(property.value);
      }
      if (!foreground) return;
      checkColorValue(foreground.value, background);
    }

    function checkColorValue(node, background) {
      const value = unwrap(node);
      if (value.type === 'ConditionalExpression') {
        checkColorValue(value.consequent, background);
        return checkColorValue(value.alternate, background);
      }
      const token = appColorToken(value);
      if (!token) return;
      if (FORBIDDEN.has(token))
        return report(value, token, FORBIDDEN.get(token));
      if (INVERSE_TOKENS.has(token) && INVERSE_CONFLICTS.has(background)) {
        const fill = token === 'onPrimary' ? 'primaryAction' : 'dangerAction';
        report(
          value,
          token,
          `appColors.${fill} 배경 위 전용 (현재 배경 appColors.${background})`,
        );
      }
    }

    return {
      ImportDeclaration(node) {
        for (const specifier of node.specifiers) {
          if (specifier.type !== 'ImportSpecifier') continue;
          if (['AppText', 'TextInput'].includes(keyName(specifier.imported)))
            textNames.add(specifier.local.name);
        }
      },
      CallExpression(node) {
        if (!isStyleSheetCreate(node)) return;
        styleSheetDepth += 1;
        const styles = unwrap(node.arguments[0]);
        if (styles && styles.type === 'ObjectExpression')
          for (const property of styles.properties)
            if (property.type === 'Property') checkStyleObject(property.value);
      },
      'CallExpression:exit'(node) {
        if (isStyleSheetCreate(node)) styleSheetDepth -= 1;
      },
      VariableDeclarator(node) {
        if (styleSheetDepth > 0 || !node.init) return;
        const init = node.init;
        if (
          node.id.type === 'Identifier' &&
          unwrap(init).type === 'ObjectExpression'
        )
          styleMaps.set(node.id.name, unwrap(init));
        const typed =
          TEXT_TYPES.has(annotationName(node.id)) ||
          (init.type === 'TSSatisfiesExpression' &&
            TEXT_TYPES.has(annotationName(init)));
        if (typed) checkStyleObject(init);
      },
      JSXOpeningElement(node) {
        if (!textNames.has(jsxName(node.name))) return;
        for (const attribute of node.attributes) {
          if (attribute.type !== 'JSXAttribute') continue;
          const name = keyName(attribute.name);
          const expression = attributeExpression(attribute);
          if (!expression) continue;
          if (name === 'style') checkStyleObject(expression);
          if (name === 'placeholderTextColor')
            checkColorValue(expression, undefined);
        }
      },
      'Program:exit'() {
        for (const name of referencedMaps) {
          const map = styleMaps.get(name);
          if (!map) continue;
          for (const property of map.properties)
            if (property.type === 'Property') checkStyleObject(property.value);
        }
      },
    };
  },
};
