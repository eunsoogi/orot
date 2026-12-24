import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { useContext, useState } from 'react';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { PageTitleText } from '../layout/PageTitleText';
import { VerticalPageSections as AdaptiveColumns } from '../layout/VerticalPageSections';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';
import { nextVisitQuestionsCopy as copy } from './copy';
import type { NextVisitQuestionsController } from './controllerTypes';
import { QuestionReviewActions } from './QuestionReviewActions';
import { useRouteStatePublisher } from './useRouteStatePublisher';
import { NextVisitGenerationSection } from './NextVisitGenerationSection';
import {
  ActionButton,
  AppointmentSection,
  ProviderSection,
} from './NextVisitComponents';
import { QuestionReviewSection } from './QuestionReviewSection';
import { SavedQuestionsSection } from './SavedQuestionsSection';
import { SourceEvidenceSheet } from './SourceEvidenceSheet';
import { createNextVisitStyles, nextVisitContentGutter } from './styles';
import { savedVisitPresentation } from './savedVisitPresentation';
import { useNextVisitPrimaryAction } from './useNextVisitPrimaryAction';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestionsScreenProps,
} from './types';

/** Displays a retained controller; navigation controls belong only to the visible route. */
export function NextVisitQuestionsScreenView<
  TReference extends NextVisitEvidenceReference,
>(
  props: NextVisitQuestionsScreenProps<TReference> & {
    readonly controller: NextVisitQuestionsController<TReference>;
    readonly navigationRouteKey?: string;
  },
) {
  const navigationInset = useNavigationContentInset();
  const [ownerWidth, setOwnerWidth] = useState(0);
  // Measure the stationary keyboard host: the visual scroll lane may widen,
  // but question rows, editor and actions still belong to the original lane.
  const edge = useNavigationEdgeVerticalScroll({
    ownerWidth,
    trailingPadding: navigationInset.paddingRight ?? nextVisitContentGutter,
  });
  const activeRoute = useContext(NavigationPrimaryActionContext) !== null;
  const styles = createNextVisitStyles(props.theme);
  const { controller } = props;
  const currentAppointmentId =
    props.appointment.status === 'ready'
      ? props.appointment.appointment.id
      : null;
  useRouteStatePublisher({
    appointmentId: currentAppointmentId,
    phase: controller.phase,
    draftQuestions: controller.draftQuestions,
    hasUnsavedChanges: controller.hasUnsavedChanges,
    onRouteStateChange: props.onRouteStateChange,
  });
  const {
    savedQuestions,
    savedCaveats,
    savedLocalNotices,
    savedError,
    savedStatus,
    savedRestorationNotice,
  } = savedVisitPresentation(
    currentAppointmentId,
    props.savedQuestions,
    controller.savedOverride,
  );
  const reviewSaved = () =>
    controller.startReview(savedQuestions, savedCaveats, savedLocalNotices);
  const canGenerate =
    props.appointment.status === 'ready' &&
    props.provider.status === 'available';
  const {
    isReviewing,
    isGenerating,
    isSaving,
    generateLabel,
    hasSharedAction,
  } = useNextVisitPrimaryAction(
    controller,
    canGenerate,
    savedQuestions.length > 0,
    reviewSaved,
  );

  const openSource = (reference: TReference) => {
    // Integrated navigation owns one detail screen; only standalone callers use the local sheet.
    if (props.onOpenSource) props.onOpenSource(reference);
    else controller.openSource(reference);
  };
  const contextPanel = (
    <View style={styles.adaptivePanel}>
      {/* Keep the heading inside its measured region so it cannot span a Duo division. */}
      <PageTitleText
        style={[styles.title, styles.contextHeading]}
        testID="next-visit-title"
      >
        {isReviewing ? copy.review.heading : copy.title}
      </PageTitleText>
      {!isReviewing ? (
        <ProviderSection
          provider={props.provider}
          onChoose={props.onOpenProviderSelection}
          theme={props.theme}
        />
      ) : null}
      {!isReviewing ? (
        <Text style={styles.introduction}>
          {savedQuestions.length > 0
            ? copy.saved.introduction
            : copy.introduction}
        </Text>
      ) : null}
      <AppointmentSection
        appointment={props.appointment}
        onRefresh={props.onRefreshAppointment}
        theme={props.theme}
      />
    </View>
  );
  const questionsPanel = (
    <View style={styles.adaptivePanel}>
      {!isReviewing ? (
        <NextVisitGenerationSection
          controller={controller}
          theme={props.theme}
          isGenerating={isGenerating}
          isSaving={isSaving}
          hasSharedAction={hasSharedAction}
          canGenerate={canGenerate}
          generateLabel={generateLabel}
          hasSavedQuestions={savedQuestions.length > 0}
        />
      ) : null}
      {isReviewing ? (
        <QuestionReviewSection
          caveats={controller.caveats}
          localNotices={controller.localNotices}
          isSaving={isSaving}
          onMove={controller.moveQuestion}
          onOpenSource={openSource}
          onRemove={controller.removeQuestion}
          onUpdate={controller.updateQuestion}
          questions={controller.draftQuestions}
          saveMessage={controller.saveMessage}
          theme={props.theme}
        />
      ) : null}
      <SavedQuestionsSection
        caveats={savedCaveats}
        localNotices={savedLocalNotices}
        errorMessage={savedError?.message}
        failureReason={savedError?.failureReason}
        isReviewing={isReviewing}
        hasSharedAction={hasSharedAction}
        onEdit={reviewSaved}
        onOpenSource={openSource}
        onRetry={props.onRetrySavedQuestions}
        questions={savedQuestions}
        restorationNotice={savedRestorationNotice}
        status={savedStatus}
        theme={props.theme}
      />
      {!hasSharedAction &&
      !isReviewing &&
      savedQuestions.length > 0 &&
      !isGenerating ? (
        <ActionButton
          disabled={!canGenerate}
          label={copy.saved.generateAgain}
          onPress={controller.generate}
          theme={props.theme}
          variant="link"
          testID="next-visit-generate"
        />
      ) : null}
      {!isReviewing &&
      controller.phase === 'saved' &&
      controller.saveMessage ? (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.muted}
          testID="next-visit-save-message"
        >
          {controller.saveMessage}
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      <KeyboardAvoidingView
        // The shared shell already handles keyboard avoidance for integrated routes.
        enabled={!activeRoute}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        onLayout={event => setOwnerWidth(event.nativeEvent.layout.width)}
        testID="next-visit-scroll-owner"
        style={styles.fill}
      >
        <ScrollView
          // Keep the edited list scrollable, and dismiss the keyboard on drag.
          {...edge.indicatorProps}
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={[
            styles.container,
            navigationInset,
            edge.contentStyle,
          ]}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          style={[styles.fill, edge.scrollViewStyle]}
          testID="next-visit-questions-scroll"
        >
          <AdaptiveColumns
            active={activeRoute}
            primary={contextPanel}
            routeKey={props.navigationRouteKey}
            secondary={questionsPanel}
            testID="next-visit-question-columns"
          />
          {isReviewing && !hasSharedAction ? (
            <QuestionReviewActions
              isReviewValid={controller.isReviewValid}
              isSaving={isSaving}
              onCancel={controller.cancelReview}
              onSave={controller.save}
              theme={props.theme}
            />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <SourceEvidenceSheet
        onClose={controller.closeSource}
        reference={controller.sourceReference}
        theme={props.theme}
      />
    </>
  );
}
