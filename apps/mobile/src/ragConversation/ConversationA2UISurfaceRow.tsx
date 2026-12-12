import { Fragment, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ConversationA2UINode } from './conversationA2UI';
import type { ConversationA2UIAlignment } from './conversationA2UIAlignment';
import { conversationA2UIComposedControl } from './conversationA2UIComposedControlState';
import {
  a2uiNaturalRowChildren,
  a2uiWeightedRow,
  a2uiChildRowWeight,
  a2uiNativeAlignment,
} from './conversationA2UINativeAlignment';
import { a2uiSurfaceStyles as styles } from './conversationA2UISurfaceStyles';
import type { A2UIReadingStyles } from './conversationA2UIReadingStyles';
import { useConversationA2UIReportAppearance } from './conversationA2UIReportHeader';
import { appSpacing } from '../layout/appSpacing';

export function ConversationA2UISurfaceRow({
  nodes,
  fontScale,
  alignment,
  renderChild,
  wrap,
}: {
  /** A report reading layout: keep children whole and wrap between them. */
  readonly wrap?: A2UIReadingStyles;
  readonly alignment?: ConversationA2UIAlignment;
  readonly nodes: readonly ConversationA2UINode[];
  readonly fontScale: number;
  readonly renderChild: (
    node: ConversationA2UINode,
    horizontal?: boolean,
  ) => ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const appearance = useConversationA2UIReportAppearance();
  const [first, ...labels] = nodes;
  // An app-owned saved evidence row is one label group, not peer report
  // columns. The existing decorative icon stays next to its wrapping text.
  if (
    appearance === 'savedReader' &&
    first?.component === 'Icon' &&
    first.name === 'info' &&
    labels.length &&
    labels.every(
      node => node.component === 'Text' && node.variant === 'caption',
    )
  ) {
    return (
      <View testID="conversation-a2ui-row" style={evidenceStyles.row}>
        {renderChild(first, true)}
        <View style={evidenceStyles.labels}>
          {labels.map(label => (
            <Fragment key={label.id}>{renderChild(label, true)}</Fragment>
          ))}
        </View>
      </View>
    );
  }
  if (wrap)
    return (
      <View testID="conversation-a2ui-row" style={wrap.evidence}>
        {nodes.map(node => (
          <View key={node.id} style={wrap.evidenceItem}>
            {renderChild(node, true)}
          </View>
        ))}
      </View>
    );
  // Prefer readable stacked order before layout, at larger text sizes, or
  // when nesting leaves too little width for two long, wrapping values.
  const contentCount = nodes.filter(
    node =>
      node.component !== 'Divider' || conversationA2UIComposedControl(node),
  ).length;
  const weightedMinWidth = a2uiWeightedRow(nodes);
  const columns =
    contentCount >= 2 &&
    fontScale < 1.4 &&
    width >= (weightedMinWidth ?? contentCount * 120) &&
    nodes.every(
      node =>
        node.component !== 'Divider' ||
        node.axis === 'vertical' ||
        conversationA2UIComposedControl(node),
    );
  return (
    <View
      testID="conversation-a2ui-row"
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={
        columns
          ? [styles.columns, a2uiNativeAlignment(alignment)]
          : styles.stack
      }
    >
      {nodes.map(node =>
        columns &&
        node.component === 'Divider' &&
        !conversationA2UIComposedControl(node) ? (
          <Fragment key={node.id}>{renderChild(node, true)}</Fragment>
        ) : (
          <View
            key={node.id}
            style={
              columns
                ? weightedMinWidth !== undefined
                  ? [
                      styles.surface,
                      {
                        flexBasis: 0,
                        flexShrink: 1,
                        flexGrow: a2uiChildRowWeight(node),
                      },
                    ]
                  : a2uiNaturalRowChildren(alignment)
                    ? styles.naturalColumn
                    : styles.column
                : styles.surface
            }
          >
            {renderChild(node)}
          </View>
        ),
      )}
    </View>
  );
}

const evidenceStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    gap: appSpacing.sm,
    minWidth: 0,
  },
  labels: { flexShrink: 1, minWidth: 0, gap: appSpacing.xs },
});
