import {
  ClassificationConfirmationCaption,
  type ClassificationCaptionCopy,
} from './ClassificationConfirmationCaption';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import {
  ClassificationReaderFrame,
  useClassificationReaderFrame,
} from './ClassificationReaderFrame';
import { ClassificationPagingActions } from './ClassificationPagingActions';
import {
  ClassificationCircleButton,
  ClassificationCircleSlot,
} from './ClassificationCircle';
import { paginateClassificationLines } from './classificationTextPagination';
import {
  useClassificationReaderLayout,
  type ClassificationReaderLayoutReceipt,
} from './useClassificationReaderLayout';
import { styles } from './ClassificationPagedStage.styles';
import { ClassificationReaderMeasurement } from './ClassificationReaderMeasurement';
interface Props {
  readonly documents: readonly string[];
  readonly caption?: ClassificationCaptionCopy;
  readonly actionTitle: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly disabled?: boolean;
  readonly testID: string;
  readonly circleSize?: number;
  readonly hideAction?: boolean;
  readonly layoutObservation?: (
    receipt: ClassificationReaderLayoutReceipt,
  ) => ReactNode;
  readonly supplementaryAction?: {
    readonly title: string;
    readonly onPress: () => void;
    readonly testID?: string;
  };
}
export function ClassificationPagedStage(props: Props) {
  const frame = useClassificationReaderFrame(props.onAction, props.documents);
  const [documentIndex, setDocumentIndex] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const readerScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const lastDocument = Math.max(0, props.documents.length - 1);
  const index = Math.min(documentIndex, lastDocument);
  const text = props.documents[index] ?? '';
  const expanded = frame.expanded || frame.closing;
  const {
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
    receipt,
    onStageLayout,
    onFooterLayout,
    onTextLayout,
    onCaptionLayout,
  } = useClassificationReaderLayout({
    text,
    opening: frame.opening,
    expanded,
    circleSize: props.circleSize,
  });
  const { available, contentHeight } = geometry;
  const captionFits =
    !!props.caption && captionHeight > 0 && captionHeight <= available;
  const measuredPages =
    lines && available > 0 ? paginateClassificationLines(lines, available) : [];
  const pages = measuredPages.length ? measuredPages : [text];
  const page = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const cannotFitLine =
    !captionFits && !!lines?.some(line => line.height > available);
  const requiresExpansion = cannotFitLine && !expanded;
  const showPaging =
    !captionFits && (pages.length > 1 || props.documents.length > 1);
  const hasFooter = showPaging || !!props.supplementaryAction;
  const awaitingReaderMeasurement =
    expanded &&
    (!measured ||
      (hasFooter && !footerMeasured) ||
      (!lines?.length && !captionFits));
  const naturalHeight =
    lines?.reduce((sum, line) => sum + line.height, 0) ?? available;
  const viewportHeight = captionFits
    ? captionHeight
    : cannotFitLine
      ? 0
      : Math.min(available, naturalHeight);
  const previous = () => {
    readerScroll.current?.scrollTo({ y: 0, animated: false });
    if (page > 0) setPageIndex(page - 1);
    else {
      setDocumentIndex(index - 1);
      setPageIndex(Number.MAX_SAFE_INTEGER);
    }
  };
  const next = () => {
    readerScroll.current?.scrollTo({ y: 0, animated: false });
    if (page < pages.length - 1) setPageIndex(page + 1);
    else {
      setDocumentIndex(index + 1);
      setPageIndex(0);
    }
  };
  const content = (
    <>
      <ClassificationReaderMeasurement
        text={text}
        identity={identity}
        caption={props.caption}
        onTextLayout={onTextLayout}
        onCaptionLayout={onCaptionLayout}
      />
      {!props.hideAction && (
        <ClassificationCircleSlot {...geometry} paneWidth={width}>
          <ClassificationCircleButton
            size={geometry.size}
            title={
              requiresExpansion
                ? t('medicalAppointments.readerShort')
                : props.actionTitle
            }
            label={
              requiresExpansion
                ? t('medicalAppointments.expandReader')
                : cannotFitLine
                  ? t('medicalAppointments.readerTooSmall')
                  : props.actionLabel
            }
            onPress={requiresExpansion ? frame.expand : frame.execute}
            disabled={
              frame.closing ||
              awaitingReaderMeasurement ||
              (!requiresExpansion && (cannotFitLine || Boolean(props.disabled)))
            }
          />
        </ClassificationCircleSlot>
      )}
      <View
        style={[styles.group, { top: geometry.captionTop }]}
        testID="classification-stage-captions"
      >
        <View
          style={[
            styles.viewport,
            {
              height: viewportHeight,
            },
          ]}
          testID="classification-text-viewport"
        >
          {captionFits && props.caption && !awaitingReaderMeasurement ? (
            <ClassificationConfirmationCaption copy={props.caption} />
          ) : !cannotFitLine && !awaitingReaderMeasurement ? (
            <View style={styles.reader}>
              <Text
                style={styles.text}
                testID="classification-page-text"
                accessibilityLiveRegion="polite"
                accessibilityHint={t('medicalAppointments.resultPosition', {
                  current: page + 1,
                  total: pages.length,
                })}
                numberOfLines={
                  expanded || measuredPages.length
                    ? undefined
                    : Math.max(1, Math.floor(available / (26 * scale)))
                }
              >
                {pages[page]?.split('\n\n').map((paragraph, item, all) => (
                  <Text key={item}>
                    {paragraph}
                    {item < all.length - 1 ? '\n\n' : ''}
                  </Text>
                ))}
              </Text>
            </View>
          ) : null}
        </View>
        <View
          key={owner}
          testID="classification-stage-footer"
          style={styles.footer}
          onLayout={onFooterLayout}
        >
          <ClassificationPagingActions
            previousDisabled={
              cannotFitLine ||
              awaitingReaderMeasurement ||
              (index === 0 && page === 0)
            }
            nextDisabled={
              cannotFitLine ||
              awaitingReaderMeasurement ||
              (index === props.documents.length - 1 &&
                page === pages.length - 1)
            }
            onPrevious={previous}
            onNext={next}
            showPaging={showPaging}
            supplementaryAction={props.supplementaryAction}
          />
        </View>
      </View>
    </>
  );
  return (
    <ClassificationReaderFrame
      {...frame}
      closeBand={
        expanded && measured
          ? { width, height, emptyTop: geometry.centerOffset }
          : undefined
      }
    >
      <View style={styles.fill} testID={props.testID} onLayout={onStageLayout}>
        {expanded ? (
          <ScrollView
            ref={readerScroll}
            testID="classification-reader-scroll"
            style={styles.fill}
            contentInsetAdjustmentBehavior="never"
          >
            <View
              testID="classification-reader-scroll-content"
              style={[styles.readerScrollContent, { height: contentHeight }]}
            >
              {content}
            </View>
          </ScrollView>
        ) : (
          content
        )}
        {receipt && props.layoutObservation?.(receipt)}
      </View>
    </ClassificationReaderFrame>
  );
}
