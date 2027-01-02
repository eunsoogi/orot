'use strict';

/** React Native style arrays take their last defined value for each property. */
function styleValue(style, key) {
  if (!Array.isArray(style)) return style?.[key];
  for (let at = style.length - 1; at >= 0; at -= 1) {
    const value = styleValue(style[at], key);
    if (value !== undefined) return value;
  }
}

/** Renderer hiding, display:none, and static zero opacity suppress visual display. */
function visuallyHidden(instance) {
  const style = instance.props?.style;
  const opacity = styleValue(style, 'opacity');
  return (
    instance.isHidden === true ||
    styleValue(style, 'display') === 'none' ||
    (typeof opacity === 'number' && opacity <= 0)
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
  'RCTSinglelineTextInputView',
  'RCTMultilineTextInputView',
]);

/** Collect only strings a host control actually displays or speaks; ignore metadata like nativeID. */
function collectVisibleProps(type, props, add) {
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
  addString(props.placeholder);
  addString(props.title);
  if (TEXT_INPUT_TYPES.has(type)) {
    addString(props.value);
    addString(props.defaultValue);
  }
  // App-owned UIKit host views receive explicit visible/spoken control copy via these props.
  if (Array.isArray(props.actions) && props.onAction)
    for (const action of props.actions) {
      addString(action?.label);
      addString(action?.accessibilityLabel);
    }
  if (Array.isArray(props.materialActions))
    for (const action of props.materialActions) {
      addString(action?.caption);
      addString(action?.label);
    }
  addString(props.actionLabel);
  addString(props.actionHint);
  addString(props.copyLabel);
  addString(props.wheelLabel);
  if (props.navigationAction && typeof props.navigationAction === 'object') {
    addString(props.navigationAction.label);
    addString(props.navigationAction.accessibilityLabel);
  }
  if (props.selector && typeof props.selector === 'object') {
    addString(props.selector.value);
    if (Array.isArray(props.selector.choices))
      for (const choice of props.selector.choices) addString(choice?.label);
  }
  if (Array.isArray(props.labels) && typeof props.wheelLabel === 'string')
    for (const label of props.labels) addString(label);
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
