import { useState } from 'react';
import { Image, ScrollView, StyleSheet } from 'react-native';

type Size = { width: number; height: number };

function usableSize({ width, height }: Size) {
  return (
    Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
  );
}

/** Scale whole image pixels, not a cropped image view, so zooming out can show every edge. */
export function photoZoomCanvas(viewport: Size, pixels: Size) {
  if (!usableSize(viewport) || !usableSize(pixels)) return;
  const scale = Math.max(
    viewport.width / pixels.width,
    viewport.height / pixels.height,
  );
  const width = pixels.width * scale;
  const height = pixels.height * scale;
  return {
    width,
    height,
    minimumZoomScale: Math.min(
      1,
      viewport.width / width,
      viewport.height / height,
    ),
    contentOffset: {
      x: Math.max(0, (width - viewport.width) / 2),
      y: Math.max(0, (height - viewport.height) / 2),
    },
  };
}

export function PhotoZoomViewport({
  photoURI,
  imageCache,
  imageLabel,
  onError,
  testID,
}: {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly imageLabel: string;
  readonly onError: () => void;
  readonly testID: string;
}) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [decoded, setDecoded] = useState<Size & { uri: string }>();
  const canvas =
    decoded?.uri === photoURI ? photoZoomCanvas(viewport, decoded) : undefined;
  return (
    <ScrollView
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      bouncesZoom
      centerContent
      contentContainerStyle={
        canvas ? { width: canvas.width, height: canvas.height } : styles.content
      }
      contentOffset={canvas?.contentOffset}
      maximumZoomScale={4}
      minimumZoomScale={canvas?.minimumZoomScale ?? 1}
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        setViewport(previous =>
          previous.width === width && previous.height === height
            ? previous
            : { width, height },
        );
      }}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      style={styles.viewport}
      testID={testID + '-zoom'}
    >
      <Image
        accessibilityRole="image"
        accessibilityLabel={imageLabel}
        onError={onError}
        onLoad={({ nativeEvent }) => {
          const { width, height } = nativeEvent.source;
          if (!usableSize({ width, height })) return;
          setDecoded(previous =>
            previous?.uri === photoURI &&
            previous.width === width &&
            previous.height === height
              ? previous
              : { uri: photoURI, width, height },
          );
        }}
        resizeMode={canvas ? 'contain' : 'cover'}
        // Preserve exact stamped-on-disk cache policy and never make an original URL fallback.
        source={
          imageCache ? { uri: photoURI, cache: imageCache } : { uri: photoURI }
        }
        style={styles.photo}
        testID={testID + '-image'}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  content: { flexGrow: 1 },
  photo: { width: '100%', height: '100%' },
});
