'use strict';

const { keyName } = require('../lib/ast');

const PALETTES = 'appColorPalettes';

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require appColors or the resolveAppColors API instead of raw palettes',
    },
    schema: [],
    messages: {
      direct:
        'appColorPalettes를 직접 import하거나 참조할 수 없습니다. 일반 스타일에는 appColors를, SVG·Animated·Chart 등 hex 문자열이 필요한 곳에는 apps/mobile/src/layout/appColors.ts의 useResolvedAppColors() 또는 resolveAppColors()와 ResolvedAppColors 타입을 사용하세요.',
    },
  },
  create(context) {
    return {
      ImportSpecifier(node) {
        if (keyName(node.imported) === PALETTES)
          context.report({ node, messageId: 'direct' });
      },
      MemberExpression(node) {
        if (!node.computed && keyName(node.property) === PALETTES)
          context.report({ node, messageId: 'direct' });
      },
      Property(node) {
        // `const { appColorPalettes } = require('../layout/appColors')`
        if (
          node.parent.type === 'ObjectPattern' &&
          keyName(node.key) === PALETTES
        )
          context.report({ node, messageId: 'direct' });
      },
    };
  },
};
