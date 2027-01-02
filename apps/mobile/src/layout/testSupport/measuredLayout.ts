import { screen } from '@testing-library/react-native';
import { PixelRatio, StyleSheet } from 'react-native';

// Jest's host-only process access; the app's TS target has no Node types.
declare const __dirname: string;
declare const process: { readonly execPath: string };
const { execFileSync } = require('node:child_process') as {
  execFileSync(
    file: string,
    args: readonly string[],
    options: { input: string; encoding: 'utf8'; maxBuffer: number },
  ): string;
};
const engine = `${__dirname}/../../../test-support/layout/yogaLayout.js`;

type Json = {
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly children: readonly (Json | string)[] | null;
};
type Style = Record<string, unknown>;
type Source = {
  readonly key: number;
  readonly style: Style;
  readonly children: readonly Source[];
  /** What a safe area view keeps clear of the edges of the window. */
  readonly safe?: { readonly top: number; readonly bottom: number };
  readonly text?: {
    readonly value: string;
    readonly size: number;
    readonly lineHeight: number;
    readonly maxLines: number;
  };
};
export type LaidOutRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};
export type LaidOutNode = LaidOutRect & {
  readonly testID?: string;
  readonly role?: string;
  readonly button: boolean;
  readonly text?: string;
  /** The lines of a text without its padding, and the height of one line. */
  readonly drawn?: LaidOutRect & { readonly lineHeight: number };
  readonly parents: readonly LaidOutNode[];
  readonly scrolls: boolean;
};
export type LayoutWindow = {
  readonly width: number;
  readonly height: number;
  readonly fontScale: number;
  readonly safeTop?: number;
  readonly safeBottom?: number;
};

const flat = (value: unknown) =>
  (StyleSheet.flatten(value as never) ?? {}) as Style;
const texts = (node: Json): string =>
  (node.children ?? [])
    .map(child => (typeof child === 'string' ? child : texts(child)))
    .join('');
const isText = (type: string) => /^(RCT)?Text$/.test(type);
const isScroll = (type: string) => type === 'RCTScrollView';

/** Lays out everything the renderer drew, as Yoga does in the app, and gives the
 * frame of each view in window points, with every scroll view at its start. */
export function layoutScreen({
  width,
  height,
  fontScale,
  safeTop = 0,
  safeBottom = 0,
}: LayoutWindow): readonly LaidOutNode[] {
  const nodes: { json: Json; parent: number | undefined; text?: string }[] = [];
  const convert = (json: Json, parent?: number, content?: Style): Source => {
    const key = nodes.length;
    const style = { ...flat(json.props.style), ...content };
    nodes.push({ json, parent });
    if (isText(json.type)) {
      const value = texts(json);
      nodes[key]!.text = value;
      // A text can say how far it grows; without a word it grows with the setting.
      const most = Number(json.props.maxFontSizeMultiplier ?? 0);
      const scale = most >= 1 ? Math.min(fontScale, most) : fontScale;
      const size = Number(style.fontSize ?? 14) * scale;
      return {
        key,
        style,
        children: [],
        text: {
          value: value || ' ',
          size,
          // Where no line is asked for, TextKit gives a Korean line the size of
          // the font (28 and 121.5 pt for 34 pt titles) and a Latin one 1.19 of it.
          lineHeight: style.lineHeight
            ? Number(style.lineHeight) * scale
            : size * (/[!-~]/.test(value) ? 1.193 : 1),
          maxLines: Number(json.props.numberOfLines ?? 0),
        },
      };
    }
    let safe: Source['safe'];
    const edges = json.props.edges as string[] | Record<string, string>;
    if (edges || /SafeAreaView/.test(json.type)) {
      const pads = (edge: string) =>
        !edges ||
        (Array.isArray(edges)
          ? edges.includes(edge)
          : (edges[edge] ?? 'off') !== 'off');
      safe = {
        top: pads('top') ? safeTop : 0,
        bottom: pads('bottom') ? safeBottom : 0,
      };
    }
    if (json.type === 'Modal' || json.type === 'RCTModalHostView')
      Object.assign(style, { position: 'absolute', width, height, top: 0 });
    const views = (json.children ?? []).filter(
      (child): child is Json => typeof child !== 'string',
    );
    if (!isScroll(json.type))
      return {
        key,
        style,
        safe,
        children: views.map(child => convert(child, key)),
      };
    const row = json.props.horizontal === true;
    const container = {
      ...(row && { flexDirection: 'row' }),
      ...flat(json.props.contentContainerStyle),
    };
    return {
      key,
      style: {
        flexGrow: 1,
        flexShrink: 1,
        ...style,
        overflow: 'scroll',
        flexDirection: row ? 'row' : 'column',
      },
      // The last child is the content; a refresh control comes before it.
      children: views.map((child, index) =>
        convert(child, key, index === views.length - 1 ? container : undefined),
      ),
    };
  };
  const json = screen.toJSON() as Json | readonly Json[] | null;
  const tops = json === null ? [] : [json].flat();
  const root: Source = {
    key: -1,
    style: {},
    children: (tops as readonly Json[]).map(top =>
      convert(top, undefined, { flexGrow: 1, flexShrink: 1 }),
    ),
  };
  const frames = JSON.parse(
    execFileSync(process.execPath, [engine], {
      input: JSON.stringify({ width, height, scale: PixelRatio.get(), root }),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  ) as Record<
    string,
    {
      frame: [number, number, number, number];
      drawn?: LaidOutRect & { lineHeight: number };
    }
  >;
  const made: (LaidOutNode | undefined)[] = [];
  nodes.forEach(({ json: { type, props }, parent, text }, key) => {
    const found = frames[key];
    if (!found) return;
    const above = parent === undefined ? undefined : made[parent];
    const [x, y, w, h] = found.frame;
    const role = (props.accessibilityRole ?? props.role) as string | undefined;
    made[key] = {
      x,
      y,
      width: w,
      height: h,
      testID: props.testID as string | undefined,
      role,
      button: role === 'button',
      text,
      drawn: found.drawn,
      parents: above ? [...above.parents, above] : [],
      scrolls: isScroll(type),
    };
  });
  return made.filter(node => node !== undefined);
}

export const overlaps = (a: LaidOutRect, b: LaidOutRect) =>
  a.x < b.x + b.width - 0.5 &&
  a.x + a.width > b.x + 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  a.y + a.height > b.y + 0.5;
