'use strict';

/** React Native style arrays take their last defined value for each property. */
function styleValue(style, key) {
  if (!Array.isArray(style)) return style?.[key];
  for (let at = style.length - 1; at >= 0; at -= 1) {
    const value = styleValue(style[at], key);
    if (value !== undefined) return value;
  }
}

/** Resolve the active numeric target of an Animated value or interpolation. */
function animatedTarget(node) {
  if (!node || typeof node !== 'object') return null;
  if (node._animation?.__active) {
    return typeof node._animation._toValue === 'number' ? node._animation._toValue : null;
  }
  if (node._parent && typeof node._getInterpolation === 'function') {
    const parent = animatedTarget(node._parent);
    if (parent === null) return null;
    const value = node._getInterpolation()(parent);
    return typeof value === 'number' ? value : null;
  }
  return null;
}

/**
 * Only an active Animated opacity targeting > 0 on this host element's own wrapper counts as
 * entering rather than hidden. Static opacity: 0, idle Animated.Value(0), fade-outs, and
 * ancestor host animations remain hidden.
 */
function animatingToVisible(instance) {
  let fiber = instance.unstable_fiber?.return;
  for (let depth = 0; depth < 6 && fiber && typeof fiber.type !== 'string'; depth += 1) {
    const opacity = styleValue(fiber.memoizedProps?.style, 'opacity');
    if (opacity && typeof opacity === 'object' && typeof opacity.__getValue === 'function') {
      const target = animatedTarget(opacity);
      if (target !== null) return target > 0;
    }
    fiber = fiber.return;
  }
  return false;
}

/** Renderer hiding, display:none, and non-entering zero opacity suppress visual display. */
function visuallyHidden(instance) {
  const style = instance.props?.style;
  const opacity = styleValue(style, 'opacity');
  return (
    instance.isHidden === true ||
    styleValue(style, 'display') === 'none' ||
    (typeof opacity === 'number' && opacity <= 0 && !animatingToVisible(instance))
  );
}

function accessibilityHidden(props) {
  return (
    props.accessibilityElementsHidden === true ||
    props['aria-hidden'] === true ||
    props.importantForAccessibility === 'no-hide-descendants'
  );
}

const hidesDescendants = (instance) =>
  visuallyHidden(instance) || accessibilityHidden(instance.props ?? {});

/** Any visual or accessibility hiding on an element or its ancestors suppresses evidence. */
function isHidden(instance) {
  for (let node = instance; node; node = node.parent) {
    if (hidesDescendants(node)) return true;
  }
  return false;
}

const TEXT_INPUT_TYPES = new Set([
  'TextInput',
  'AndroidTextInput',
  'RCTSinglelineTextInputView',
  'RCTMultilineTextInputView',
]);
const REFRESH_CONTROL_TYPES = new Set(['RefreshControl', 'RCTRefreshControl']);

const fiberName = (fiber) => {
  const inner = fiber?.type?.type ?? fiber?.type?.render ?? fiber?.type;
  return typeof inner === 'function'
    ? (fiber.type.displayName ?? inner.displayName ?? inner.name)
    : null;
};

/**
 * Collect only strings a host control actually displays or speaks; ignore metadata like nativeID
 * and scope custom UIKit props to the host types that render them.
 */
function collectVisibleProps(type, props, add, instance) {
  const addString = (value) => {
    if (typeof value === 'string' && value) add(value);
  };
  if (props.accessible !== false) {
    addString(props.accessibilityLabel);
    addString(props['aria-label']);
    addString(props.accessibilityHint);
    addString(props.accessibilityValue?.text);
    if (Array.isArray(props.accessibilityActions))
      for (const action of props.accessibilityActions) addString(action?.label);
  }
  if (TEXT_INPUT_TYPES.has(type)) {
    // RN single-line and multiline TextInput display value (or uncontrolled defaultValue / child
    // text); placeholder is hidden whenever effective text is non-empty (TextInput.d.ts, RCTUITextView.mm).
    const propText =
      typeof props.value === 'string'
        ? props.value
        : typeof props.defaultValue === 'string'
          ? props.defaultValue
          : typeof props.text === 'string'
            ? props.text
            : '';
    const text =
      propText || (typeof props.value === 'string' || !instance ? '' : visibleText(instance));
    if (text) addString(text);
    else addString(props.placeholder);
  } else if (REFRESH_CONTROL_TYPES.has(type)) {
    addString(props.title);
  }
  // App-owned UIKit host views receive explicit visible/spoken control copy via these props.
  if (type === 'NavigationGlassView' && Array.isArray(props.actions) && props.onAction) {
    for (const action of props.actions) {
      addString(action?.label);
      addString(action?.accessibilityLabel);
    }
  } else if (type === 'MaterialSwipeSurface' && Array.isArray(props.materialActions)) {
    for (const action of props.materialActions) {
      addString(action?.caption);
      addString(action?.label);
    }
  } else if (
    type === 'GlassIconButton' ||
    fiberName(instance?.unstable_fiber?.return) === 'GlassIconButtonTestAdapter'
  ) {
    addString(props.actionLabel);
    addString(props.actionHint);
    if (props.navigationAction && typeof props.navigationAction === 'object') {
      addString(props.navigationAction.label);
      addString(props.navigationAction.accessibilityLabel);
    }
    if (props.selector && typeof props.selector === 'object') {
      addString(props.selector.value);
      if (Array.isArray(props.selector.choices))
        for (const choice of props.selector.choices) addString(choice?.label);
    }
  } else if (type === 'ComposerGlassActionView') {
    addString(props.actionLabel);
    addString(props.actionHint);
  } else if (type === 'ConversationBubbleCopyView') {
    addString(props.copyLabel);
  } else if (type === 'DietPartyWheel') {
    addString(props.wheelLabel);
    if (Array.isArray(props.labels) && typeof props.wheelLabel === 'string')
      for (const label of props.labels) addString(label);
  }
}

function visibleText(instance) {
  return instance.children
    .map((child) => {
      if (hidesDescendants(child)) return '';
      return typeof child.text === 'string' ? child.text : visibleText(child);
    })
    .join('');
}

module.exports = { collectVisibleProps, hidesDescendants, isHidden, visibleText };
