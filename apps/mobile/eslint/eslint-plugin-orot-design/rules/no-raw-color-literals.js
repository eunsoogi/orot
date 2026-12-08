'use strict';

const namedColors = require('../lib/namedColors');
const {
  isStylePropName,
  isStyleSheetCreate,
  keyName,
  staticString,
  templateHead,
} = require('../lib/ast');

const HEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const FUNCTIONAL = /^(?:rgba?|hsla?)\s*\(/i;
const SHADOW_BLACK = new Set(['#000', '#000000']);
const COLOR_KEYS = new Set([
  'color',
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderRightColor',
  'borderStartColor',
  'borderEndColor',
  'shadowColor',
  'tintColor',
  'textDecorationColor',
  'textShadowColor',
  'overlayColor',
  'placeholderTextColor',
  'selectionColor',
  'cursorColor',
  'underlayColor',
  'thumbColor',
  'trackColor',
  'fallbackFillColor',
  'fallbackBorderColor',
  'fill',
  'stroke',
  'stopColor',
  'iconBackground',
]);
// Values that pass through expressions without changing which literal reaches the color slot.
const PASS_THROUGH = new Set([
  'ConditionalExpression',
  'LogicalExpression',
  'ArrayExpression',
  'ObjectExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'JSXExpressionContainer',
  'TemplateLiteral',
]);

function isDynamicColorCall(node) {
  return (
    node.type === 'CallExpression' && keyName(node.callee) === 'DynamicColorIOS'
  );
}

/** Find the slot a literal flows into and whether that slot is a color or style context. */
function colorContext(node) {
  let child = node;
  let slot;
  for (
    let parent = node.parent;
    parent;
    child = parent, parent = parent.parent
  ) {
    if (parent.type === 'Property' && parent.value === child) {
      slot = slot || keyName(parent.key);
      if (COLOR_KEYS.has(keyName(parent.key))) return { color: true, slot };
    } else if (parent.type === 'JSXAttribute') {
      const name = keyName(parent.name);
      return {
        color: COLOR_KEYS.has(name) || isStylePropName(name),
        slot: slot || name,
      };
    } else if (parent.type === 'AssignmentPattern' && parent.right === child) {
      // Default parameters named like a color slot, e.g. `tint`, `fill = 'red'`.
      const name = keyName(parent.left) || '';
      return { color: /colou?r/i.test(name) || COLOR_KEYS.has(name), slot };
    } else if (isStyleSheetCreate(parent) || isDynamicColorCall(parent)) {
      return { color: true, slot };
    } else if (!PASS_THROUGH.has(parent.type)) {
      return { color: false, slot };
    }
  }
  return { color: false, slot };
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow raw color literals outside apps/mobile/src/layout/appColors.ts',
    },
    schema: [],
    messages: {
      raw: "원시 색상 리터럴('{{value}}')을 직접 사용할 수 없습니다. apps/mobile/src/layout/appColors.ts의 시맨틱 토큰(예: appColors.text, appColors.surface, appColors.primaryText)을 사용하세요. 라이트/다크 값을 문자열로 직접 받아야 하면(SVG·차트·네이티브 모듈) useResolvedAppColors() 또는 resolveAppColors(scheme)를 사용하세요. SVG·차트·고정 블랙 미디어 등 불가피한 예외는 사유를 명시한 eslint-disable 주석이 필요합니다.",
    },
  },
  create(context) {
    function check(node) {
      const value = staticString(node) ?? templateHead(node);
      if (typeof value !== 'string') return;
      if (node.type === 'Literal' && node.parent.type === 'TemplateLiteral')
        return;
      const trimmed = value.trim();
      const unambiguous = HEX.test(trimmed) || FUNCTIONAL.test(trimmed);
      const named = namedColors.has(trimmed.toLowerCase());
      if (!unambiguous && !named) return;
      const parentType = node.parent.type;
      if (
        [
          'ImportDeclaration',
          'ExportNamedDeclaration',
          'ExportAllDeclaration',
        ].includes(parentType) ||
        parentType === 'TSLiteralType'
      )
        return;
      const { color, slot } = colorContext(node);
      if (!unambiguous && !color) return;
      if (slot === 'shadowColor' && SHADOW_BLACK.has(trimmed.toLowerCase()))
        return;
      context.report({ node, messageId: 'raw', data: { value: trimmed } });
    }
    return { Literal: check, TemplateLiteral: check };
  },
};
