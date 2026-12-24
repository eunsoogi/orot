/**
 * What was reviewed for the check that only the shared rule draws buttons at the
 * top. Change an entry only after you saw that the new button is not at the top of
 * a screen, a modal or a viewer; one that is there belongs to the shared rule.
 */

/** Files with the glass circle of a top button for something else, and how many
 * elements in each take a press. */
export const otherGlassButtons: Record<string, readonly [number, string]> = {
  'diet/MealReviewEditButton.tsx': [1, 'beside a row of the meal review'],
  'diseaseHypotheses/SummaryHeader.tsx': [
    1,
    'in the scrolled page, only where no navigation shell holds it',
  ],
  'layout/ModalShortRailCloseEscape.tsx': [
    1,
    'Close beside content when a side rail is too short',
  ],
  'navigation/NavigationCommitControls.tsx': [
    1,
    'Save and Cancel above the bottom dock',
  ],
  'navigation/NavigationUnfitRailEscape.tsx': [
    1,
    'More beside content when a side rail is too short',
  ],
  'providers/selection/FeatureModelSelectorRow.tsx': [
    0,
    'a menu in a settings row',
  ],
  'ragConversation/ConversationHeaderActions.tsx': [
    2,
    'in the page, only where no navigation shell holds them',
  ],
  'ragConversation/ConversationHistoryHeader.tsx': [2, 'in the scrolled list'],
  'ragConversation/ConversationJumpToLatest.tsx': [2, 'above the composer'],
  'recording/RecordingLibraryHeading.tsx': [1, 'in the scrolled list'],
  'recording/RecordingLibraryRowFace.tsx': [2, 'Play in a row of the list'],
  'recording/RecordingPlaybackButton.tsx': [1, 'Play beside a recording'],
  'recording/RecordingScreenHeader.tsx': [
    1,
    'in the page, only where no navigation shell holds it',
  ],
  'recording/RecordingSessionPanel.tsx': [4, 'the record controls'],
  'voiceConversation/VoiceConversationControl.tsx': [2, 'in the composer'],
  'voiceSettings/LiveVoiceCatalogSelect.tsx': [0, 'a menu in a settings row'],
};

/** Styles that lie over other content in files with a button. */
export const otherOverlays: Record<string, readonly [string[], string]> = {
  'diet/MealCard.tsx': [['check'], 'the selection mark of a card'],
  'diet/MealDetailPhotoActions.tsx': [
    ['controls'],
    'Add and Remove on the photo of a meal, in the scrolled page',
  ],
  'diet/MealReviewDraft.tsx': [['trailing'], 'Edit at the end of a row'],
  'externalMedicalEvidence/ExternalMedicalEvidencePresentation.tsx': [
    ['selectionIndicator'],
    'the line beside a selected result',
  ],
  'layout/ConfirmActionSheetSurface.tsx': [['rail'], 'the side rail'],
  'layout/FloatingTopActionRow.tsx': [['row'], 'the shared row itself'],
  'layout/FullScreenPhotoViewer.tsx': [['controlsSide'], 'the side rail'],
  'layout/ModalShortRailCloseEscape.tsx': [
    ['slot'],
    'Close beside content when a side rail is too short',
  ],
  'medicalAppointments/ClassificationCircle.tsx': [
    ['slot'],
    'a circle of the stage',
  ],
  'medicalAppointments/ClassificationMovingStage.tsx': [
    ['slot'],
    'a circle that moves on the stage',
  ],
  'medicalAppointments/ClassificationPagedStage.tsx': [
    ['measurement'],
    'a hidden copy that is measured',
  ],
  'medicalAppointments/ClassificationResultDetail.tsx': [
    ['panel'],
    'the text beside a circle',
  ],
  'medicalAppointments/ClassificationResultsStage.tsx': [
    ['sideList'],
    'the list beside the circles',
  ],
  'navigation/NavigationPageActionButtons.tsx': [
    ['railActions'],
    'the side rail',
  ],
  'ragConversation/ConversationAttachmentChooserModal.tsx': [
    ['card'],
    'the menu above the composer',
  ],
  'ragConversation/ConversationAttachmentTray.tsx': [
    ['removeTarget'],
    'Remove on an attachment',
  ],
  'ragConversation/ConversationJumpToLatest.tsx': [
    ['host'],
    'above the composer',
  ],
  'recording/RecordingSessionPanel.tsx': [
    ['secondaryAction'],
    'beside the record button',
  ],
  'routes/overview/OverviewMetricSelectionEditor.tsx': [
    ['target'],
    'the line where a dragged tile lands',
  ],
  'routes/overview/OverviewMetricTiles.tsx': [
    ['placed', 'slot'],
    'a tile in its place',
  ],
};

/** Native views that React mounts. None of them has a button at the top; the date
 * sheet takes its buttons from the native form of the shared rule. */
export const nativeViews: Record<string, readonly string[]> = {
  'calendar/OrotScheduleAnchorCommitNativeComponent.ts': [
    'OrotScheduleAnchorCommit',
  ],
  'calendar/OrotScheduleTimelineNativeComponent.ts': ['OrotScheduleTimeline'],
  'dateSelection/DateSelectionSheet.tsx': ['DateSelectionSheetAnchor'],
  'diet/MealPhotoCardImage.tsx': ['MealPhotoCardImage'],
  'diet/NativeDietWheel.ts': ['DietPartyWheel'],
  'layout/AppProgress.tsx': ['AppProgressView'],
  'layout/AppSymbol.tsx': ['AppSymbolView'],
  'layout/GlassIconButton.tsx': ['GlassIconButton'],
  'layout/NativeGlassBackdrop.tsx': ['ComposerGlassView'],
  'layout/NativeMaterialSwipe.tsx': ['MaterialSwipeSurface'],
  'layout/SectionSelectionGlass.tsx': ['SectionSelectionGlassView'],
  // `?` is a name in a constant: the thumbnail, the bubble copy and the reply.
  'medicalDocuments/MedicalDocumentThumbnailHost.tsx': ['?'],
  'navigation/NavigationGeometryProvider.tsx': ['NavigationGeometryView'],
  'navigation/NavigationGlassSurface.tsx': ['NavigationGlassView'],
  'ragConversation/ConversationBubbleCopyHost.tsx': ['?'],
  'ragConversation/ConversationGlassAction.tsx': ['ComposerGlassActionView'],
  'ragConversation/ConversationHistoryListPane.tsx': [
    'ConversationHistoryView',
  ],
  'routes/overview/OverviewFloatingProfileReply.tsx': ['?'],
  'routes/overview/OverviewWidgetLongPressSurface.tsx': [
    'OverviewWidgetLongPressView',
  ],
};

/** Swift files that make a bar, a bar button or a glass button. */
export const nativeButtons: Record<string, readonly string[]> = {
  // The two screens that UIKit draws, both placed by FloatingTopActionGeometry.
  'OrotMobile/DateSelectionSheetActionHost.swift': [
    'FloatingTopActionRow',
    'NavigationGlassSurfaceView',
  ],
  'OrotMobile/MedicalDocumentViewerActionChrome.swift': ['GlassIconButton'],
  // Holds the viewer; its bar is always hidden.
  'OrotMobile/MedicalDocumentRetainedViewer.swift': ['UINavigationController'],
  'Navigation/FloatingTopActionRow.swift': ['GlassIconButton'],
  // The view managers of the shared React components.
  'Navigation/GlassIconButton.swift': ['GlassIconButton'],
  'Navigation/NavigationGlassSurfaceGeometry.swift': [
    'NavigationGlassSurfaceView',
  ],
};
