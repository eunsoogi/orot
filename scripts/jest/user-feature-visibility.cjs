'use strict';

/** React Native style arrays take their last defined value for each property. */
function styleValue(style, key) {
  if (!Array.isArray(style)) return style?.[key];
  for (let at = style.length - 1; at >= 0; at -= 1) {
    const value = styleValue(style[at], key);
    if (value !== undefined) return value;
  }
}

/** Renderer hiding and layout hiding suppress both drawing and accessibility. */
function layoutHidden(instance) {
  return instance.isHidden === true || styleValue(instance.props?.style, 'display') === 'none';
}

function accessibilityHidden(props) {
  return (
    props.accessibilityElementsHidden === true ||
    props['aria-hidden'] === true ||
    props.importantForAccessibility === 'no-hide-descendants'
  );
}

const hidesDescendants = (instance) =>
  layoutHidden(instance) || accessibilityHidden(instance.props ?? {});

/** A labelled ancestor may speak for drawn text, but cannot reveal a hidden layout. */
function isHidden(instance, isDrawn) {
  let hidden = false;
  for (let node = instance; node; node = node.parent) {
    if (layoutHidden(node)) return true;
    if (accessibilityHidden(node.props ?? {})) hidden = true;
    else if (isDrawn && node.props?.accessibilityLabel) hidden = false;
  }
  return hidden;
}

function visibleText(instance) {
  return instance.children
    .map((child) => {
      if (hidesDescendants(child)) return '';
      return typeof child.text === 'string' ? child.text : visibleText(child);
    })
    .join('');
}

module.exports = { hidesDescendants, isHidden, visibleText };
