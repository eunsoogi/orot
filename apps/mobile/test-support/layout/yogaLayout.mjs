/**
 * Lays out a tree of React Native styles with Yoga, the engine of the app, and
 * prints the frame of every node in window points. Jest runs CommonJS and Yoga
 * is an ES module with WebAssembly, so `measuredLayout.ts` runs this as a
 * process: JSON on stdin, JSON on stdout.
 *
 * Text is the only estimate. Its line height is what the style asks for; its
 * width is a fixed share of the font size, because the host has no iOS fonts.
 */
import {
  Align,
  Direction,
  Display,
  Edge,
  Errata,
  FlexDirection,
  Gutter,
  Justify,
  MeasureMode,
  Overflow,
  PositionType,
  Wrap,
  loadYoga,
} from 'yoga-layout/load';

const Yoga = await loadYoga();
const edges = {
  '': Edge.All,
  Left: Edge.Left,
  Right: Edge.Right,
  Top: Edge.Top,
  Bottom: Edge.Bottom,
  Start: Edge.Start,
  End: Edge.End,
  Horizontal: Edge.Horizontal,
  Vertical: Edge.Vertical,
};
const aligns = {
  auto: Align.Auto,
  'flex-start': Align.FlexStart,
  center: Align.Center,
  'flex-end': Align.FlexEnd,
  stretch: Align.Stretch,
  baseline: Align.Baseline,
  'space-between': Align.SpaceBetween,
  'space-around': Align.SpaceAround,
};
const keywords = {
  alignItems: ['setAlignItems', aligns],
  alignSelf: ['setAlignSelf', aligns],
  alignContent: ['setAlignContent', aligns],
  flexDirection: [
    'setFlexDirection',
    {
      column: FlexDirection.Column,
      'column-reverse': FlexDirection.ColumnReverse,
      row: FlexDirection.Row,
      'row-reverse': FlexDirection.RowReverse,
    },
  ],
  flexWrap: [
    'setFlexWrap',
    { nowrap: Wrap.NoWrap, wrap: Wrap.Wrap, 'wrap-reverse': Wrap.WrapReverse },
  ],
  justifyContent: [
    'setJustifyContent',
    {
      'flex-start': Justify.FlexStart,
      center: Justify.Center,
      'flex-end': Justify.FlexEnd,
      'space-between': Justify.SpaceBetween,
      'space-around': Justify.SpaceAround,
      'space-evenly': Justify.SpaceEvenly,
    },
  ],
  position: [
    'setPositionType',
    { absolute: PositionType.Absolute, relative: PositionType.Relative },
  ],
  display: ['setDisplay', { none: Display.None, flex: Display.Flex }],
  overflow: [
    'setOverflow',
    {
      visible: Overflow.Visible,
      hidden: Overflow.Hidden,
      scroll: Overflow.Scroll,
    },
  ],
};
/** Lengths take points or a share of the parent; `auto` is written out. */
const lengths = {
  width: 'setWidth',
  height: 'setHeight',
  minWidth: 'setMinWidth',
  maxWidth: 'setMaxWidth',
  minHeight: 'setMinHeight',
  maxHeight: 'setMaxHeight',
  flexBasis: 'setFlexBasis',
  aspectRatio: 'setAspectRatio',
  flex: 'setFlex',
  flexGrow: 'setFlexGrow',
  flexShrink: 'setFlexShrink',
};
const gaps = {
  gap: Gutter.All,
  rowGap: Gutter.Row,
  columnGap: Gutter.Column,
};
const lowerEdges = {
  top: Edge.Top,
  left: Edge.Left,
  right: Edge.Right,
  bottom: Edge.Bottom,
  start: Edge.Start,
  end: Edge.End,
};

function applyStyle(node, style) {
  for (const [key, value] of Object.entries(style)) {
    if (value === null || value === undefined) continue;
    const keyword = keywords[key];
    if (keyword) {
      const known = keyword[1][value];
      if (known === undefined) throw new Error(`Unknown ${key}: ${value}`);
      node[keyword[0]](known);
    } else if (key in lengths) node[lengths[key]](value);
    else if (key in gaps) node.setGap(gaps[key], value);
    else if (key in lowerEdges) node.setPosition(lowerEdges[key], value);
    else {
      const box = /^(margin|padding)(\w*)$/.exec(key);
      const border = /^border(\w*)Width$/.exec(key);
      if (box && box[2] in edges)
        node[box[1] === 'margin' ? 'setMargin' : 'setPadding'](
          edges[box[2]],
          value,
        );
      else if (border && border[1] in edges)
        node.setBorder(edges[border[1]], value);
    }
  }
}

const advance = character =>
  character === ' ' ? 0.28 : character.codePointAt(0) > 0x1100 ? 0.865 : 0.56;

/** Breaks between words, and inside a word that is longer than a line. */
function breakLines(text, size, width) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = 0;
    const end = () => {
      lines.push(line);
      line = 0;
    };
    for (const word of paragraph.split(/(?<= )/)) {
      const parts = [...word].map(character => advance(character) * size);
      const length = parts.reduce((sum, part) => sum + part, 0);
      // A space at the end of a line hangs over it.
      const seen = word.endsWith(' ') ? length - parts.at(-1) : length;
      if (line && line + seen > width + 0.5) end();
      if (seen <= width + 0.5) line += length;
      else
        for (const part of parts) {
          if (line && line + part > width + 0.5) end();
          line += part;
        }
    }
    end();
  }
  return lines.map(line => Math.min(line, Math.max(width, size)));
}

const input = JSON.parse(
  await new Promise(resolve => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => (text += chunk));
    process.stdin.on('end', () => resolve(text));
  }),
);
const config = Yoga.Config.create();
config.setPointScaleFactor(input.scale);
config.setErrata(Errata.All);
const measured = new Map();
const safeViews = [];

function build(source) {
  const node = Yoga.Node.create(config);
  applyStyle(node, source.style);
  if (source.text) {
    const { value, size, lineHeight, maxLines } = source.text;
    node.setMeasureFunc((width, mode) => {
      const room = mode === MeasureMode.Undefined ? Infinity : width;
      const all = breakLines(value, size, room);
      const lines = maxLines ? all.slice(0, maxLines) : all;
      measured.set(source, lines);
      return {
        width:
          mode === MeasureMode.Exactly
            ? width
            : Math.min(room, Math.max(...lines)),
        height: lines.length * lineHeight,
      };
    });
  } else
    source.children.forEach((child, i) => node.insertChild(build(child), i));
  source.node = node;
  if (source.safe) safeViews.push(source);
  return node;
}

const frames = {};
function read(source, left, top) {
  const { node } = source;
  if (node.getDisplay() === Display.None) return;
  const x = left + node.getComputedLeft();
  const y = top + node.getComputedTop();
  const frame = [x, y, node.getComputedWidth(), node.getComputedHeight()];
  const lines = measured.get(source);
  // The drawn lines, without the padding that keeps them off the buttons.
  const drawn = lines && {
    x: x + node.getComputedPadding(Edge.Left),
    y: y + node.getComputedPadding(Edge.Top),
    width: Math.max(...lines),
    height: lines.length * source.text.lineHeight,
    lineHeight: source.text.lineHeight,
  };
  frames[source.key] = { frame, drawn };
  source.children.forEach(child => read(child, x, y));
}

const root = build(input.root);
root.setWidth(input.width);
root.setHeight(input.height);
const layout = () => {
  root.calculateLayout(input.width, input.height, Direction.LTR);
  read(input.root, 0, 0);
};
layout();
// A safe area view adds only what its own frame has under the safe edges. The
// outer one comes last in `build` and moves the ones inside it.
for (const { key, node, safe } of safeViews.reverse()) {
  const [, y, , height] = frames[key]?.frame ?? [0, 0, 0, 0];
  const add = (edge, extra) => {
    if (extra > 0) node.setPadding(edge, node.getComputedPadding(edge) + extra);
  };
  add(Edge.Top, safe.top - y);
  add(Edge.Bottom, y + height - (input.height - safe.bottom));
  layout();
}
process.stdout.write(JSON.stringify(frames));
