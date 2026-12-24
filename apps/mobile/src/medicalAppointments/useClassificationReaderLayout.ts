import { useRef, useState } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { classificationCircleGeometry } from './ClassificationCircle';
import { fitClassificationReaderGeometry } from './classificationReaderGeometry';
import type { ClassificationTextLine } from './classificationTextPagination';

export interface ClassificationReaderLayoutReceipt {
  readonly opening: number;
  readonly expanded: boolean;
  readonly width: number;
  readonly height: number;
  readonly fontScale: number;
  readonly footerHeight: number;
  readonly lineHeight: number;
  readonly lineCount: number;
  readonly available: number;
  readonly contentHeight: number;
  readonly circleSize: number;
  readonly circleTop: number;
}

/** Text, caption and footer receipts belong to the measured reader surface, not
 * just its width: a modal can open at the same width as the previous route. */
export function useClassificationReaderLayout({
  text,
  opening,
  expanded,
  circleSize,
}: {
  readonly text: string;
  readonly opening: number;
  readonly expanded: boolean;
  readonly circleSize?: number;
}) {
  const window = useWindowDimensions();
  const scale = window.fontScale;
  const surface = JSON.stringify([opening, expanded]);
  const [bounds, setBounds] = useState({
    width: 0,
    height: 0,
    surface: '',
  });
  const ownsBounds = bounds.surface === surface;
  const measured = ownsBounds && bounds.height > 0;
  const { width, height } = ownsBounds ? bounds : window;
  const owner = JSON.stringify([surface, width, scale]);
  const identity = JSON.stringify([owner, text]);
  const latest = useRef({ surface, owner, identity });
  latest.current = { surface, owner, identity };
  const [footer, setFooter] = useState<{ key: string; height: number }>();
  const [measurement, setMeasurement] = useState<{
    key: string;
    lines: readonly ClassificationTextLine[];
  }>();
  const [caption, setCaption] = useState<{ key: string; height: number }>();
  const footerMeasured = footer?.key === owner;
  const footerHeight = footer?.key === owner ? footer.height : 0;
  const lines = measurement?.key === identity ? measurement.lines : null;
  const captionHeight = caption?.key === identity ? caption.height : 0;
  const lineHeight =
    lines?.reduce((maximum, line) => Math.max(maximum, line.height), 0) ?? 0;
  const preferred = classificationCircleGeometry(
    width,
    height,
    scale,
    expanded ? undefined : circleSize,
  );
  const geometry = fitClassificationReaderGeometry(
    preferred,
    width,
    height,
    footerHeight,
    lineHeight,
    expanded,
  );

  return {
    width,
    height,
    scale,
    measured,
    footerMeasured,
    owner,
    identity,
    geometry,
    lines,
    captionHeight,
    receipt:
      measured && footerMeasured && lines?.length
        ? {
            opening,
            expanded,
            width,
            height,
            fontScale: scale,
            footerHeight,
            lineHeight,
            lineCount: lines.length,
            available: geometry.available,
            contentHeight: geometry.contentHeight,
            circleSize: geometry.size,
            circleTop: geometry.centerOffset,
          }
        : undefined,
    onStageLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      if (latest.current.surface === surface)
        setBounds({ width: layout.width, height: layout.height, surface });
    },
    onFooterLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      if (latest.current.owner === owner)
        setFooter({ key: owner, height: layout.height });
    },
    onTextLayout: (event: {
      nativeEvent: { lines: readonly ClassificationTextLine[] };
    }) => {
      if (latest.current.identity === identity)
        setMeasurement({ key: identity, lines: event.nativeEvent.lines });
    },
    onCaptionLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      if (latest.current.identity === identity)
        setCaption({ key: identity, height: layout.height });
    },
  };
}
