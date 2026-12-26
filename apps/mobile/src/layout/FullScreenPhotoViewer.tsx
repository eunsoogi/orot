import { useState } from 'react';
import { fullScreenPhotoViewerStyles as styles } from './fullScreenPhotoViewerStyles';
import { Modal, View, useColorScheme } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { navigationText } from '../i18n/navigation';
import { NavigationGeometryProvider } from '../navigation/NavigationGeometryProvider';
import {
  fullWindowOrientations,
  useModalCompactActionLane,
  useOwnedModalCompactClose,
} from './MeasuredModalRail';
import { NavigationActionButton } from '../navigation/NavigationActionButton';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
} from '../navigation/NavigationGlassSurface';
import { PhotoZoomViewport } from './PhotoZoomViewport';
import { FloatingTopActionHost } from './FloatingTopActionHost';
import { modalGlassRailProps } from './usePhotoViewerRail';
import { useRetainedMeasuredModalRail } from './useRetainedMeasuredModalRail';
import { useModalRailActions } from './useModalRailActions';
import {
  useRailPreservingFullscreenPresentation,
  type RailPreservingFullscreenPresentation,
} from './useRailPreservingModal';
import { ModalShortRailCloseEscape } from './ModalShortRailCloseEscape';
const closeActionId = 'page:close-photo';
const deleteActionId = 'page:delete-photo';
type PhotoViewerProps = {
  readonly photoURI: string;
  readonly imageCache?: 'reload';
  readonly onClose: () => void;
  readonly onError?: () => void;
  readonly closeLabel?: string;
  readonly imageLabel: string;
  readonly deletePhoto?: Readonly<{ label: string; onPress: () => void }>;
  readonly testID: string;
};
export function FullScreenPhotoViewer({
  onClose,
  onError = onClose,
  closeLabel = navigationText.close.accessibilityLabel,
  ...photo
}: PhotoViewerProps) {
  const presentation = useRailPreservingFullscreenPresentation(true);
  return (
    <Modal
      visible
      presentationStyle={presentation.style}
      animationType="fade"
      supportedOrientations={fullWindowOrientations}
      onRequestClose={onClose}
      testID={photo.testID}
    >
      <SafeAreaProvider>
        <NavigationGeometryProvider>
          <PhotoViewerStage
            key={photo.photoURI}
            {...photo}
            onClose={onClose}
            onError={onError}
            closeLabel={closeLabel}
            presentation={presentation}
          />
        </NavigationGeometryProvider>
      </SafeAreaProvider>
    </Modal>
  );
}
function PhotoViewerStage({
  photoURI,
  imageCache,
  onClose,
  onError,
  closeLabel,
  imageLabel,
  deletePhoto,
  testID,
  presentation,
}: PhotoViewerProps & {
  readonly presentation: RailPreservingFullscreenPresentation;
  readonly onError: () => void;
  readonly closeLabel: string;
}) {
  const insets = useSafeAreaInsets();
  const rail = useRetainedMeasuredModalRail(insets);
  const compact = useModalCompactActionLane();
  const owner = useOwnedModalCompactClose(
    rail,
    !rail && !compact.occupiedShort,
    onClose,
    presentation,
  );
  const top = owner.show && compact.top;
  const isDark = useColorScheme() === 'dark';
  const action: NavigationGlassAction = {
    id: closeActionId,
    label: navigationText.close.label,
    accessibilityLabel: closeLabel,
    systemImageName: 'xmark',
    railAnchor: 'top',
    testID: testID + '-close',
  };
  const remove: NavigationGlassAction | undefined =
    deletePhoto && ((top && compact.measured) || rail)
      ? {
          id: deleteActionId,
          label: deletePhoto.label,
          accessibilityLabel: deletePhoto.label,
          systemImageName: 'trash',
          destructive: true,
          railAnchor: 'top',
          testID: testID + '-delete',
        }
      : undefined;
  const actions = remove ? [action, remove] : [action];
  const activate = (id: string) => {
    if (id === closeActionId) onClose();
    if (id === deleteActionId && remove) deletePhoto?.onPress();
  };
  const [photoOwner, setPhotoOwner] = useState({ uri: photoURI, revision: 0 });
  if (photoOwner.uri !== photoURI)
    setPhotoOwner({ uri: photoURI, revision: photoOwner.revision + 1 });
  const placement = useModalRailActions(
    rail,
    actions,
    activate,
    testID,
    String(photoOwner.revision),
  );
  const recover = Boolean(
    (rail || compact.occupiedShort) && !placement.keepsRailAction(action.id),
  );
  const activateDock = (id: string) => {
    if (rail || owner.canActivate()) placement.activate(id);
  };
  const close = (
    <NavigationGlassSurface
      actions={placement.actions}
      scrollRailPlan={placement.scrollRailPlan}
      shortRailMount={placement.shortRailMount}
      actionPresentationRevision={placement.actionPresentationRevision}
      isPageDock
      {...modalGlassRailProps(rail)}
      onAction={({ nativeEvent }) => activateDock(nativeEvent.id)}
      style={
        rail
          ? [styles.railSurface, { width: rail.controlWidth }]
          : styles.compactSurface
      }
      fallbackStyle={rail ? undefined : styles.compactFallback}
      testID={testID + '-close-surface'}
    >
      <View
        style={[
          styles.fallbackClose,
          rail && styles.fallbackRail,
          rail
            ? {
                paddingTop: rail.top,
                ...(rail.side === 'left'
                  ? { paddingLeft: rail.edge }
                  : { paddingRight: rail.edge }),
              }
            : undefined,
        ]}
      >
        {placement.actions.map(item => (
          <NavigationActionButton
            key={item.id}
            accessibilityLabel={item.accessibilityLabel}
            disabled={Boolean(item.disabled)}
            isDarkAppearance={isDark}
            onPress={() => activateDock(item.id)}
            symbol={item.systemImageName}
            destructive={item.destructive}
            circular={!rail}
            rail={Boolean(rail)}
            testID={item.testID}
          />
        ))}
      </View>
    </NavigationGlassSurface>
  );
  const controls = (
    <SafeAreaView
      pointerEvents="box-none"
      edges={rail ? [] : ['bottom', 'left', 'right']}
      style={
        rail
          ? [
              styles.controlsSide,
              { width: rail.laneWidth },
              rail.side === 'left' ? styles.controlsLeft : styles.controlsRight,
            ]
          : styles.compactBar
      }
      testID={testID + (recover ? '-rail-host' : '-controls')}
    >
      {close}
    </SafeAreaView>
  );
  return (
    <View
      style={styles.screen}
      accessibilityViewIsModal
      onAccessibilityEscape={() => {
        if (placement.canActivate()) onClose();
      }}
    >
      <FloatingTopActionHost
        actions={top ? actions : []}
        onAction={id => (owner.canActivate() ? activate(id) : undefined)}
        testID={testID + '-controls'}
      >
        <View style={styles.stage} testID={testID + '-stage'}>
          <PhotoZoomViewport
            key={photoURI}
            photoURI={photoURI}
            imageCache={imageCache}
            imageLabel={imageLabel}
            onError={onError}
            testID={testID}
          />
        </View>
      </FloatingTopActionHost>
      {top ? null : rail || owner.show ? controls : null}
      {recover ? (
        <ModalShortRailCloseEscape
          action={action}
          onClose={() => {
            if (placement.isRailEscapeCurrent(action.id)) onClose();
          }}
          ownedSide={rail?.side}
          ownedAxis={rail?.ownedAxis}
          actions={rail ? actions : undefined}
          onAction={id => {
            if (placement.isRailEscapeCurrent(id)) activate(id);
          }}
          testID={testID + '-controls'}
        />
      ) : null}
    </View>
  );
}
