import {
  createConversationA2UITabSelections,
  watchConversationA2UITabSelections,
} from './conversationA2UITabSelectionLifetime';
import { ConversationA2UISurfaceRow } from './ConversationA2UISurfaceRow';
import * as composedUi from './ConversationA2UIComposedControl';
import {
  conversationA2UIComposedControl,
  hasConversationA2UIComposedControls,
} from './conversationA2UIComposedControlState';
import { ConversationA2UITabs } from './ConversationA2UITabs';
import * as modalUi from './ConversationA2UIModal';
import { createConversationA2UIModalArbiter } from './conversationA2UIModalArbiter';
import { conversationA2UIModalFor } from './conversationA2UIModalWire';
import { conversationA2UIComposedResetLabel } from './conversationA2UIComposedReset';
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { useWindowDimensions, View } from 'react-native';
import { ConversationA2UIHorizontalList } from './ConversationA2UIHorizontalList';
import { AppText } from '../layout/AppText';
import { renderA2UIInlineRichText } from './ConversationA2UIInlineRichText';
import { AppSymbol } from '../layout/AppSymbol';
import { a2uiSurfaceStyles as styles } from './conversationA2UISurfaceStyles';
import {
  a2uiTextStyle,
  useA2UIReadingStyles,
} from './conversationA2UIReadingStyles';
import { appColors } from '../layout/appColors';
import {
  a2uiNativeAlignment,
  a2uiStretchedColumnChild,
} from './conversationA2UINativeAlignment';
import { conversationA2UIDisplayIcons } from './conversationA2UIStaticCatalog';
import type { ConversationA2UINode } from './conversationA2UI';
import { ConversationA2UILocalDraftControls } from './ConversationA2UILocalDraftControls';
import {
  ConversationA2UILocalDraftOwner,
  useOwnedConversationA2UIStamp,
} from './conversationA2UILocalDraftOwner';
import { conversationA2UILocalDraftFor } from './conversationA2UILocalDraftFrames';
import * as reportHeader from './conversationA2UIReportHeader';
import { ConversationA2UIDivider } from './ConversationA2UIDivider';
import {
  ConversationA2UIScopedActionButton,
  ConversationA2UIScopedActionProvider,
} from './ConversationA2UIScopedActionView';
import * as scopedActions from './conversationA2UIScopedAction';

/** The caller supplies only the parser's verified tree, not wire messages.
 * No catalog values are spread into native props or turned into actions. */
export function ConversationA2UISurface({
  root,
  testID,
}: {
  readonly root: ConversationA2UINode;
  readonly testID?: string;
}) {
  const { fontScale } = useWindowDimensions();
  const modalAdmission = useMemo(createConversationA2UIModalArbiter, [root]);
  const owner = useContext(ConversationA2UILocalDraftOwner);
  const draft = conversationA2UILocalDraftFor(root);
  const composed = hasConversationA2UIComposedControls(root);
  const surface = useOwnedConversationA2UIStamp(
    owner,
    root,
    !!draft || composed || scopedActions.hasConversationA2UIScopedActions(root),
  );
  const isCurrent = useCallback(
    () => surface !== undefined && owner?.surface(root) === surface,
    [owner, root, surface],
  );
  const [revision, setRevision] = useState(0);
  // Replacing or retiring the exact native owner destroys the panel memory.
  const tabSelections = useMemo(
    () =>
      composed && surface
        ? createConversationA2UITabSelections(root, revision)
        : undefined,
    [composed, root, surface, revision],
  );
  useLayoutEffect(() => {
    if (!owner || !tabSelections) return;
    return watchConversationA2UITabSelections({
      selections: tabSelections,
      isCurrent,
      subscribe: owner.subscribe,
      refresh: () => setRevision(previous => previous + 1),
    });
  }, [isCurrent, owner, tabSelections]);
  const reset = useCallback(() => {
    if (!isCurrent()) return;
    tabSelections?.retire();
    setRevision(previous => (isCurrent() ? previous + 1 : previous));
  }, [isCurrent, tabSelections]);
  const composedOwner =
    composed && surface
      ? {
          surface,
          current: isCurrent,
          canAct: owner?.canAct,
          subscribe: owner?.subscribe,
          revision,
          reset,
          tabSelections,
        }
      : undefined;
  return (
    <View testID={testID} style={styles.surface}>
      <modalUi.ConversationA2UIModalRoot.Provider value={root}>
        <modalUi.ConversationA2UIModalAdmission.Provider value={modalAdmission}>
          <composedUi.ConversationA2UIComposedOwner.Provider
            value={composedOwner}
          >
            <ConversationA2UIScopedActionProvider
              root={root}
              surface={surface}
              isCurrent={isCurrent}
              owner={owner}
            >
              <SurfaceNode key={root.id} node={root} fontScale={fontScale} />
            </ConversationA2UIScopedActionProvider>
          </composedUi.ConversationA2UIComposedOwner.Provider>
        </modalUi.ConversationA2UIModalAdmission.Provider>
      </modalUi.ConversationA2UIModalRoot.Provider>
      {draft && owner && surface && (
        <ConversationA2UILocalDraftControls
          approved={draft}
          isCurrent={isCurrent}
          subscribe={owner.subscribe}
          surfaceId={surface}
        />
      )}
    </View>
  );
}

function SurfaceNode({
  node,
  fontScale,
  horizontal = false,
}: {
  readonly horizontal?: boolean;
  readonly node: ConversationA2UINode;
  readonly fontScale: number;
}) {
  const reportText = reportHeader.useConversationA2UIReportText(node);
  const reading = useA2UIReadingStyles();
  const resetLabel = conversationA2UIComposedResetLabel(node);
  if (resetLabel)
    return <composedUi.ConversationA2UIComposedReset label={resetLabel} />;
  const scopedAction = scopedActions.conversationA2UIScopedAction(node);
  if (scopedAction)
    return <ConversationA2UIScopedActionButton spec={scopedAction} />;
  const control = conversationA2UIComposedControl(node);
  if (control)
    return <composedUi.ConversationA2UIComposedControl control={control} />;
  const modal = conversationA2UIModalFor(node);
  if (modal)
    return (
      <modalUi.ConversationA2UIModal
        trigger={<SurfaceNode node={modal.children[0]} fontScale={fontScale} />}
        panel={<SurfaceNode node={modal.children[1]} fontScale={fontScale} />}
      />
    );
  const { component } = node;
  if (component === 'Divider')
    return (
      <ConversationA2UIDivider
        vertical={node.axis === 'vertical' && horizontal}
      />
    );
  if (component === 'Icon')
    return (
      <AppSymbol
        name={conversationA2UIDisplayIcons[node.name]}
        color={appColors.secondary}
      />
    );
  if (component === 'Tabs')
    return (
      <ConversationA2UITabs
        tabs={node.tabs}
        renderChild={child => (
          <SurfaceNode node={child} fontScale={fontScale} />
        )}
      />
    );
  if (component === 'Text')
    return (
      <AppText
        allowFontScaling
        {...reportText}
        style={a2uiTextStyle(node, reading, reportText.accessibilityRole)}
      >
        {renderA2UIInlineRichText(node)}
      </AppText>
    );
  if (component === 'List' && node.direction === 'horizontal')
    return (
      <ConversationA2UIHorizontalList
        fontScale={fontScale}
        alignment={node.alignment}
        children={node.children.map(child => ({
          id: child.id,
          content: <SurfaceNode node={child} fontScale={fontScale} />,
        }))}
      />
    );
  if (component === 'Row')
    return (
      <ConversationA2UISurfaceRow
        wrap={reading}
        nodes={node.children}
        fontScale={fontScale}
        alignment={node.alignment}
        renderChild={(child, rowAxis) => (
          <SurfaceNode
            node={child}
            fontScale={fontScale}
            horizontal={rowAxis}
          />
        )}
      />
    );
  const stackTestID = reportHeader.conversationA2UIStackTestIDs.has(component)
    ? `conversation-a2ui-${component.toLowerCase()}`
    : undefined;
  const stackStyle =
    component === 'Card'
      ? (reading ?? styles).card
      : [styles.stack, a2uiNativeAlignment(node.alignment)];
  return (
    <View testID={stackTestID} style={stackStyle}>
      {node.children.map(child =>
        node.alignment?.justify === 'stretch' ? (
          <View key={child.id} style={a2uiStretchedColumnChild}>
            <SurfaceNode node={child} fontScale={fontScale} />
          </View>
        ) : (
          <SurfaceNode key={child.id} node={child} fontScale={fontScale} />
        ),
      )}
    </View>
  );
}
