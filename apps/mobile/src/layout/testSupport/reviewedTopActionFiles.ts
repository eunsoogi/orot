/**
 * What was reviewed for the check that only the shared rule draws buttons at the
 * top. Change an entry only after you saw that the new button is not at the top of
 * a screen, a modal or a viewer; one that is there belongs to the shared rule.
 */

/** Files with the glass circle of a top button for something else, and how many
 * elements in each take a press. */
export const otherGlassButtons: Record<string, readonly [number, string]> = {
  'diet/MealReviewEditButton.tsx': [1, 'beside a row of the meal review'],
  'layout/ModalShortRailCloseEscape.tsx': [
    1,
    'Close beside content when a side rail is too short',
  ],
  'navigation/NavigationCommitControls.tsx': [
    1,
    'Save and Cancel above the bottom dock',
  ],
  'navigation/MeasuredEscapeActions.tsx': [
    1,
    'Original direct actions in the single measured safe slot beside an unfit rail',
  ],
  'navigation/NavigationGlassFallbackSurface.tsx': [
    1,
    'Original direct actions inside the positively measured physical rail clip',
  ],
  'providers/selection/FeatureModelSelectorRow.tsx': [
    0,
    'a menu in a settings row',
  ],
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
  'medicalAppointments/ClassificationResultDetail.tsx': [
    ['panel'],
    'the text beside a circle',
  ],
  'medicalAppointments/ClassificationResultsStage.tsx': [
    ['sideList'],
    'the list beside the circles',
  ],
  'navigation/NavigationGlassFallbackSurface.tsx': [
    ['measuredClip'],
    'Only the positively measured physical rail clip, never the top row',
  ],
  'navigation/NavigationPageActionButtons.tsx': [
    ['railActions'],
    'the side rail',
  ],
  'navigation/NavigationRouteScrollView.tsx': [
    ['paint'],
    'noninteractive paint beyond the native scroll clip during a widget drag',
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
    ['liftedSurface', 'placed', 'slot'],
    'the noninteractive lifted background and the tile in its place',
  ],
  'ui/charts/ChartRangeRenderer.tsx': [
    ['bucket'],
    'transparent selection targets aligned with marks inside the clipped chart plot',
  ],
};

/** The one screen that keeps a header over its content at the height of the top
 * buttons. The owner decided on 2026-12-24 that the Schedule keeps its pinned title,
 * month and weekdays on glass. The buttons there still come from the shared rule.
 * Another screen needs a decision of the owner, not an entry. */
export const pinnedHeaderException = {
  component: 'SchedulePinnedMaterial',
  styles: { 'calendar/SchedulePinnedMaterial.tsx': ['header'] },
  usedBy: [
    'calendar/ScheduleContinuousCalendar.tsx',
    'calendar/ScheduleNativeTimelineCalendar.tsx',
    'calendar/useScheduleContinuousPosition.ts',
  ],
};

/** Other styles at the top over the whole width; none is a band for buttons. */
export const otherPinned: Record<string, readonly [string[], string]> = {
  'assistantAppearance/FloatingAssistantSurface.tsx': [
    ['overlay'],
    'the profile of Overview, which has no top button but Settings',
  ],
  'layout/TitleBlurSurface.tsx': [
    ['material'],
    'the blur behind that profile and the title of the document list',
  ],
  'medicalAppointments/ClassificationPagedStage.styles.ts': [
    ['measurement'],
    'a hidden copy that is measured',
  ],
  'medicalDocuments/MedicalDocumentLibraryHeader.tsx': [
    ['header', 'scrollingMaterial'],
    'the title of the document list, which has no top button but Settings',
  ],
  'navigation/NavigationSheetGrabber.tsx': [
    ['anchoredSlot'],
    'the handle of a sheet',
  ],
  'navigation/navigationActionBarStyles.ts': [
    ['measurementHost'],
    'a hidden copy that is measured',
  ],
  'navigation/useCompactChromeGeometry.ts': [
    ['frame'],
    'the area of the shared row, which draws nothing itself',
  ],
  'ragConversation/ConversationScreen.styles.ts': [
    ['placeholderMeasurement'],
    'a hidden copy that is measured',
  ],
};

/** What draws the glass or the blur of an area instead of a button. */
export const glassAreas: Record<string, readonly string[]> = {
  NativeGlassBackdrop: [
    'calendar/ScheduleAgendaSelectAction.tsx',
    'calendar/SchedulePinnedMaterial.tsx',
    'layout/TitleBlurSurface.tsx',
    'ragConversation/ComposerGlassBackground.tsx',
    'ragConversation/ConversationAttachmentChooserModal.tsx',
    'ragConversation/FloatingComposerSurface.tsx',
    'routes/overview/OverviewWidgetInsertionMarker.tsx',
  ],
  TitleBlurSurface: [
    'assistantAppearance/FloatingAssistantSurface.tsx',
    'medicalDocuments/MedicalDocumentLibraryHeader.tsx',
  ],
};

/** Native views that React mounts. None of them has a button at the top; the date
 * sheet takes its buttons from the native form of the shared rule. */
export const nativeViews: Record<string, readonly string[]> = {
  // The zero-size, inaccessible startup observation marker has no controls.
  'appEntry/OrotColdOverviewMountNativeComponent.ts': ['OrotColdOverviewMount'],
  'calendar/OrotScheduleAnchorCommitNativeComponent.ts': [
    'OrotScheduleAnchorCommit',
  ],
  'calendar/OrotScheduleTimelineNativeComponent.ts': ['OrotScheduleTimeline'],
  'dateSelection/AppDateTimePicker.tsx': ['AppDateTimePicker'],
  'dateSelection/DateSelectionSheet.tsx': ['DateSelectionSheetAnchor'],
  'diet/MealPhotoCardImage.tsx': ['MealPhotoCardImage'],
  'diet/NativeDietWheel.ts': ['DietPartyWheel'],
  'layout/AppProgress.tsx': ['AppProgressView'],
  'layout/AppSymbol.tsx': ['AppSymbolView'],
  'layout/GlassIconButton.tsx': ['GlassIconButton'],
  'layout/HealthDecoration.tsx': ['AppHealthDecoration'],
  'layout/NativeAppSlider.ts': ['AppSliderView'],
  'layout/NativeGlassBackdrop.tsx': ['ComposerGlassView'],
  'layout/NativeMaterialSwipe.tsx': ['MaterialSwipeSurface'],
  'layout/SectionSelectionGlass.tsx': ['SectionSelectionGlassView'],
  // `?` is a name in a constant: the thumbnail, the bubble copy and the reply.
  'medicalDocuments/MedicalDocumentThumbnailHost.tsx': ['?'],
  'navigation/NavigationGeometryProvider.tsx': ['NavigationGeometryView'],
  'navigation/NavigationLocalSurfaceContext.ts': ['NavigationLocalSurfaceView'],
  'navigation/NavigationGlassSurface.tsx': ['NavigationGlassView'],
  'ragConversation/ConversationBubbleCopyHost.tsx': ['?'],
  'ragConversation/ConversationGlassAction.tsx': ['ComposerGlassActionView'],
  'routes/overview/OverviewFloatingProfileReply.tsx': ['?'],
  'routes/overview/OverviewWidgetLongPressSurface.tsx': [
    'OverviewWidgetLongPressView',
  ],
  'ui/charts/NativeHealthPlot.tsx': ['AppHealthPlotView'],
  'ui/charts/NativeRangePlot.tsx': ['AppRangePlot'],
};

/** Swift files that make a bar, a bar button or a glass button. */
export const nativeButtons: Record<string, readonly string[]> = {
  // Hosts only the SwiftUI chart within the native plot bounds, without a bar.
  'OrotMobile/AppHealthPlotView.swift': ['UIHostingController'],
  // The two screens that UIKit draws, both placed by FloatingTopActionGeometry.
  'OrotMobile/DateSelectionSheetActionHost.swift': [
    'FloatingTopActionRow',
    'NavigationGlassSurfaceView',
  ],
  'OrotMobile/MedicalDocumentViewerRailPresentation.swift': ['GlassIconButton'],
  // Holds the viewer; its bar is always hidden.
  'OrotMobile/MedicalDocumentRetainedViewer.swift': ['UINavigationController'],
  'Navigation/FloatingTopActionRow.swift': ['GlassIconButton'],
  // The view managers of the shared React components.
  'Navigation/GlassIconButton.swift': ['GlassIconButton'],
  'Navigation/NavigationGlassSurfaceGeometry.swift': [
    'NavigationGlassSurfaceView',
  ],
};
