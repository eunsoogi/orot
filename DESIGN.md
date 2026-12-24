# Orot Design System

This document defines the visual, interaction, and accessibility rules for new and existing screens and links them to the current implementation. See [README.md](README.md) for the product overview and [docs/development.md](docs/development.md) for development procedures.

## Basis and scope

Orot uses clear hierarchy, generous spacing, and familiar iOS controls. Branding, colors, and icon choices follow this design system. Screens show actual records, appointments, permissions, and errors. Example health information and availability states must never appear as real user data.

Repository source defines implemented color values and shared APIs. Use this document for reusable design rules. Keep release history and implementation progress out of this guide; record revision-specific verification evidence in the owning PR or issue.

## Visual principles

- Make one primary action clear on each screen. Use secondary buttons or quieter list rows for supporting actions.
- Distinguish the main heading, body, supporting information, and status. Let Korean sentences wrap naturally; do not truncate content to reproduce a sample line count.
- Establish hierarchy through background and card luminance and through primary and secondary text colors. Never communicate state through blue, red, or green alone.
- Use spacing and rounded corners to group information. Avoid meaningless decoration, stacked translucent backgrounds, and fixed elements that obscure content.
- Render empty, loading, error, selected, and disabled states from actual application state. Preserve medical provenance, warnings, save status, and permission boundaries.

## Colors

The shared palette is `appColorPalettes` and `appColors` in [`apps/mobile/src/layout/appColors.ts`](apps/mobile/src/layout/appColors.ts). Use the appropriate semantic token instead of adding arbitrary HEX values to screens.

| Role             | Light     | Dark      | Use                              |
| ---------------- | --------- | --------- | -------------------------------- |
| `primary`        | `#3182f6` | `#3182f6` | Emphasized icons and system tint |
| `primaryAction`  | `#1b64da` | `#1b64da` | Filled primary actions           |
| `onPrimary`      | `#ffffff` | `#ffffff` | Content on `primaryAction`       |
| `primaryText`    | `#1b64da` | `#9fc2ff` | Links and unfilled emphasis      |
| `primarySoft`    | `#e8f3ff` | `#18365a` | Subtle emphasis backgrounds      |
| `background`     | `#f2f4f6` | `#101318` | Screen canvas                    |
| `surface`        | `#ffffff` | `#1c222a` | Cards and input surfaces         |
| `text`           | `#191f28` | `#f2f4f6` | Primary content                  |
| `secondary`      | `#5e6875` | `#a1acb8` | Supporting text and metadata     |
| `border`         | `#e5e8eb` | `#38424e` | Dividers and outlines            |
| `warning`        | `#704800` | `#ffd89e` | Warning text                     |
| `warningSurface` | `#fff4d6` | `#3a2d18` | Warning backgrounds              |
| `danger`         | `#8a1c1c` | `#ffb4ab` | Error and risk text              |
| `dangerSurface`  | `#fde8e8` | `#48211f` | Error backgrounds                |
| `dangerAction`   | `#b3261e` | `#b3261e` | Filled destructive actions       |
| `onDanger`       | `#ffffff` | `#ffffff` | Content on `dangerAction`        |

On iOS, `primaryText`, state colors, backgrounds, surfaces, text, secondary text, and borders follow the system appearance through `DynamicColorIOS`. `primary`, `primaryAction`, `onPrimary`, `dangerAction`, and `onDanger` are fixed in both palettes. Other platforms currently use the light palette.

[`appColors.test.ts`](apps/mobile/src/layout/__tests__/appColors.test.ts) checks selected body, surface, secondary text, primary action, warning, and danger combinations for at least 4.5:1 contrast. This does not prove contrast across every screen or translucent surface, or readability on a device. Recheck affected combinations when changing colors or their backgrounds.

Code that needs plain color strings for the current appearance, such as SVG, charts or native modules, uses [`useResolvedAppColors()`](apps/mobile/src/layout/appColors.ts) or `resolveAppColors(scheme)`. Only `appColors.ts` reads `appColorPalettes` directly.

Next-visit questions have a separate [`NextVisitQuestionsTheme`](apps/mobile/src/nextVisitQuestions/types.ts). Its colors, spacing, radii, and type sizes are local to that feature until explicitly promoted into a shared API. [`nextVisitQuestionsRoutePresentation.ts`](apps/mobile/src/aiFeatures/integration/nextVisitQuestionsRoutePresentation.ts) builds theme colors as strings and must be checked when the palette changes.

## Typography and Dynamic Type

Use the system font. [`AppText`](apps/mobile/src/layout/AppText.tsx) supplies the default text color and Dynamic Type scaling. Sizes come from [`appTypography.ts`](apps/mobile/src/layout/appTypography.ts): `appFontSizes` runs from `micro` 11pt through `body` 16pt and `headline` 17pt to `pageTitle` 34pt and `display` 38pt, `appLineHeights` pairs each size with a line height, and `appTypography` presets combine size, line height and weight without Dynamic Type props. Below 28pt a line height is at least 1.25× its size; from 28pt it is at least 1.2×. A size outside the scale needs a reasoned lint exception, such as the 46pt wide-screen splash title. The next-visit theme keeps its own sizes until it migrates.

Define the heading, body, and supporting roles before choosing sizes and line heights consistent with adjacent screens. Allow system text scaling. Avoid fixed heights and single-line limits that clip content. Inspect long Korean text, large text, and button labels in the running app. Do not disable scaling with `allowFontScaling={false}`.

Custom UIKit text must also support larger text. Scale labels with the system content-size category and allow their containers to grow without clipping or obscuring touch targets.

## Spacing, corners, icons, and touch targets

Padding, margin and gap use [`appSpacing`](apps/mobile/src/layout/appSpacing.ts): `micro` 2, `xs` 4, `tight` 6, `sm` 8, `compact` 10, `md` 12, `cozy` 14, `lg` 16, `xl` 20, `xxl` 24, `bottom` 28, `xxxl` 32 and `wide` 40pt. [`hubSpacing`](apps/mobile/src/layout/hubSpacing.ts) maps hub gutters onto it. Corners use [`appRadii`](apps/mobile/src/layout/appRadii.ts): `xxs` 2 through `xs` 4, `sm` 8, `md` 12, `control` 14, `lg` 16, `card` 18, `xl` 20, `xxl` 24 and `glass` 28pt. Circles and capsules use `appRadii.full` or `diameter / 2`, so their geometry stays exact. Negative offsets negate a token, such as `-appSpacing.xl`. Zero, `StyleSheet.hairlineWidth` and values computed from sizes stay as they are. The next-visit theme's spacing and 12pt radius remain feature-local until it migrates.

Current shared component dimensions:

- `AppButton`: regular minimum height 48pt and minimum width 44pt; compact minimum height 44pt and minimum width 44pt; radius 14pt (12pt compact), horizontal padding 16pt (12pt compact).
- `NavigationActionButton`: minimum height 50pt, minimum width 72pt, radius 24pt.
- `NavigationGlassSurface`: default navigation surface 48pt; non-native fallback radius 28pt.
- Adjacent contextual sidebar controls use the shared 48pt action height and 12pt gap (60pt center pitch), including Back and the first top-anchored page action across separate hosts. Root tab buttons and intentionally opposite-end action groups keep their separate layout.
- `CheckboxIndicator`: 18pt symbol within a 44pt touch target.

Prefer the SF Symbols bridge in [`AppSymbol`](apps/mobile/src/layout/AppSymbol.tsx). Compact body and navigation symbols use an 18pt design target; intentionally large illustrations may opt into an explicit size. The current oversized callers are the 34pt [blood-pressure outcome mark](apps/mobile/src/healthkit/bloodPressure/BloodPressureImportCompletion.tsx) and the 52pt [recording microphone control](apps/mobile/src/recording/RecordingSessionPanel.tsx). Bare body symbols use the restrained primary tint, while semantic colors remain caller-owned. Decorative symbols are hidden from the accessibility tree, so their enclosing button or row must provide a meaningful accessible name.

Keep actual touch targets at least 44pt. The visible glyph size does not establish the touch target. Selected tabs distinguish both icon and label and expose their selected state to accessibility.

## Shared APIs and screen examples

| API                                                                         | Role and boundary                                                                                                                          |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [`AppText`](apps/mobile/src/layout/AppText.tsx)                             | Applies the default text color. Screen styles own size and heading hierarchy.                                                              |
| [`AppButton`](apps/mobile/src/layout/AppButton.tsx)                         | Provides primary, surface, list, text, destructive and cancel actions with compact sizing, accessible names, disabled and progress states. |
| [`AppSymbol`](apps/mobile/src/layout/AppSymbol.tsx)                         | Displays a decorative SF Symbol. The enclosing control owns its accessible name.                                                           |
| [`CheckboxIndicator`](apps/mobile/src/layout/CheckboxIndicator.tsx)         | Draws a check indicator. The enclosing control owns selection and touch handling.                                                          |
| [`NavigationActionBar`](apps/mobile/src/navigation/NavigationActionBar.tsx) | Connects root tabs or contextual back, home, and primary actions to navigation.                                                            |
| [`SafeAreaLayout`](apps/mobile/src/layout/SafeAreaLayout.tsx)               | Handles safe areas and scrolling for standalone screens outside the shared navigation shell.                                               |

[`WelcomeRoute`](apps/mobile/src/routes/WelcomeRoute.tsx) separates actual appointment and recording states into cards, empty states, errors, and retry actions. [`RecordsRoute`](apps/mobile/src/routes/RecordsRoute.tsx) groups records and import actions. [`RouteLoadError`](apps/mobile/src/routes/RouteLoadError.tsx) presents recoverable errors with a heading, alert, and retry. Use [`AppointmentForm`](apps/mobile/src/appointments/AppointmentForm.tsx) as a reference for input labels and states. There is no shared input component yet.

## States and interaction

| State       | Presentation rule                                                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Loading     | Show a status or progress indicator while content is prepared. Expose asynchronous action state through `busy`.                        |
| Empty       | Distinguish it from an error. Explain the absence of data and the available next action.                                               |
| Error       | Use `danger` and announce the error. Provide a real recovery action when retry is possible.                                            |
| Disabled    | Preserve the reason and state and expose `disabled`. Opacity alone is insufficient.                                                    |
| Selected    | Combine a non-color cue such as a shape or symbol with the accessible selection state.                                                 |
| Destructive | Explain the consequence of deletion or cancellation and use native confirmation where needed. Do not use `danger` as a general accent. |

### AppButton migration contract

`AppButton` keeps `primary` as its default so existing primary actions retain their emphasis. New and migrated callers should set an explicit `variant` when the action is not the screen's main action:

The Records heading puts the primary recording action next to its title. Records and its Schedule submenu use the default app canvas. The right-aligned recording button uses the native glass surface.

- `primary` is the filled action for the clearest next step.
- `secondary` is a borderless filled surface action with primary text; `neutral` uses the same surface with neutral text.
- `list` fills the caller's row with a transparent, left-aligned action. It accepts non-interactive `leadingContent` and `trailingContent` plus a `summary`; unless the caller supplies an explicit accessible label, the button announces its title and summary together. Keep accessory content decorative, and leave group layout, dividers, icon meaning and the action callback with the caller.
- `text` is an unfilled, centered action for inline or low-emphasis use.
- `destructive` uses the danger surface and text. Keep deletion and other confirmation flows with the caller.
- `cancel` is an unfilled neutral text action. It does not change what the caller's cancel callback does.
- `size="compact"` reduces padding while preserving 44pt minimum height and width. Do not set a fixed height; labels must remain free to wrap and scale.
- `busy` shows progress, exposes the button's busy accessibility state, and disables repeated activation while preserving the action label. The caller owns the operation and when to start or stop progress.

Keep actual touch targets at least 44pt in every appearance and size. Text should use Dynamic Type scaling, and surface, text, and danger colors should use the dynamic shared tokens. Variants change presentation only; callers retain ownership of callbacks, data, routing, consent and save semantics.

### Borderless-first surfaces

Ordinary shared action surfaces, provider account cards, model choices, saved-model summaries and segmented-control containers use fill, spacing and rounded grouping rather than decorative outlines. Keep selected symbols, accessible selection state and filled selected segments; removing an outline must not remove a state cue. The shared button retains its minimum target and Dynamic Type geometry.

Borders are not prohibited everywhere. Preserve functional text-input boundaries, keyboard focus indicators, selected-state outlines when no equivalent non-color cue exists, clinical warning/destructive emphasis and separators needed to distinguish dense data. UIKit owns native Glass edges; never cover them with a custom outline or imitate them with transparency. A screen-local border is an exception to review by function, not permission to add decorative frames around ordinary content.

This shared-surface migration does not change consent, provider availability, selection, cancellation, routing or data handling. Feature-specific medical record, appointment and editing surfaces remain subject to the functional exceptions above and should be evaluated separately before removal. Verify light and dark appearances with readable labels and identifiable selected states; native focus and increased-contrast behavior cannot be inferred from a style-only test.

## Navigation, safe areas, and keyboards

Shared routes use [`NavigationRouteAdapter`](apps/mobile/src/navigation/NavigationRouteAdapter.tsx), [`NavigationViewport`](apps/mobile/src/navigation/NavigationViewport.tsx), [`NavigationRouteScrollView`](apps/mobile/src/navigation/NavigationRouteScrollView.tsx), and [`NavigationActionBar`](apps/mobile/src/navigation/NavigationActionBar.tsx). Do not shrink the screen to make room for a fixed bar. `NavigationViewport` measures the actual bar height, and scrolling content reserves that bottom inset so the final content remains visible. Do not add an inset twice when the parent already owns the safe area.

Standalone screens use [`SafeAreaLayout`](apps/mobile/src/layout/SafeAreaLayout.tsx). Preserve `automaticallyAdjustKeyboardInsets` and `keyboardShouldPersistTaps="handled"` on applicable scrolling screens, and verify `KeyboardAvoidingView` behavior for forms. The keyboard must not obscure the primary action or prevent scrolling.

iOS navigation uses native UIKit controls in [`NavigationGlassView.swift`](apps/mobile/ios/Navigation/NavigationGlassView.swift). Root tabs share one continuous system Glass surface, with one selection indicator that moves between tabs. Back and Home on inner screens each retain their own regular Liquid Glass surface without selected-tab emphasis. Primary and destructive task actions use the same untinted system Glass as other navigation actions, with semantic icon colors only. Older navigation fallbacks stay clear. Shared sheet, modal and photo controls retain their existing styling unless they explicitly opt into the navigation chrome treatment. Do not stack extra translucent backgrounds over system material. The React Native fallback surface is a `View` and must not be described as native Liquid Glass.

The five root tabs and their accessible names are defined in [`rootTabs.ts`](apps/mobile/src/navigation/rootTabs.ts). Native tab composition lives in [`NavigationGlassComponents.swift`](apps/mobile/ios/Navigation/NavigationGlassComponents.swift) and [`NavigationGlassView.swift`](apps/mobile/ios/Navigation/NavigationGlassView.swift); the JavaScript fallback is [`RootTabActions.tsx`](apps/mobile/src/navigation/RootTabActions.tsx); height constants are in [`navigationLayout.ts`](apps/mobile/src/navigation/navigationLayout.ts). Root tabs and contextual actions have distinct sizing and selection behavior. Use the following root-tab dimensions and platform treatments:

| Property              | Native iOS                                                                                                                                                                                        | JavaScript fallback                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Root-tab surface      | 60pt surface with 52pt root controls                                                                                                                                                              | Minimum item height 52pt plus 4pt vertical surface padding on each side; may grow with large text |
| Icon and label        | SF Symbol 18pt regular, `UILabel` 12pt medium, 4pt gap                                                                                                                                            | 18pt icon on a 20pt line, 12pt label on a 16pt line, 2pt gap                                      |
| Selected state        | Capsule around icon and label; `secondarySystemFill` with appearance-aware foreground, brighter in dark high contrast                                                                             | No added fill; appearance-aware `primaryText` foreground and selected accessibility state         |
| Touch target          | Button height 52pt, minimum width 44pt                                                                                                                                                            | Minimum item height 52pt and width 44pt                                                           |
| Material and emphasis | Root tabs share `UIGlassEffect` on iOS 26+ and system material on earlier iOS; primary, secondary, and destructive actions, Back, and Home use untinted `.glass()` on iOS 26+ or a clear fallback | React Native `View`; no native Liquid Glass material                                              |

The default detail surface is `NAVIGATION_SURFACE_HEIGHT` 48pt; the root-tab surface is 60pt. Do not interchange them. When the keyboard is hidden and the bar handles its own safe area, move the root-tab surface 10pt into the bottom inset to reduce excess screen-edge space. Keep the full available inset while the keyboard is visible. Native selected tabs use the neutral system selection indicator; JavaScript uses appearance-aware selected foreground only. Preserve the same recognizable selection hierarchy on both platforms.

Root-tab selection and contextual back/home/primary actions have different roles. Preserve routes, unsaved-input confirmation, and recording transition restrictions when changing their presentation.

## Adaptive iPhone and Duo layouts

The [Duo screen inventory](docs/design/duo/coverage.md) maps root tabs, guarded routes, local forms, sheets, system presentations, and unresolved entry points to design references. A component export or generated image does not establish a reachable screen or working Duo support. Confirm the caller and renderer before adapting or excluding a surface.

Ordinary iPhone navigation retains the bottom bar and its existing labels. The Duo presentation uses icons only in a content-free right navigation lane: Back at the upper right, Home and root tabs at the lower right. Preserve each control's SF Symbol, accessible name, selected trait, disabled state, and action. Hiding a visible label must not remove its VoiceOver name. Root selection remains one continuous indicator within the shared Glass surface; Back and Home never acquire persistent selection emphasis.

Keep the existing Back control at 48 by 48pt and match the navigation exterior width to it. Use the shared 18pt compact glyph target for Back, Home, and root tabs; do not scale controls to fill expanded space. The bottom-bar dimensions above remain the ordinary iPhone contract, not dimensions for a stretched vertical bar. Keep a visible gap below the actual system-reserved region, including when that region expands. Never place records, editors, the conversation composer, or fixed task actions inside the navigation lane.

Choose content columns from the current window's usable geometry, four-sided safe areas, navigation occlusion, keyboard, and text size. Device names and fold-state booleans do not establish usable space. Compact, expanded, rotated, and left/right Split View windows must remain readable; a single column is valid whenever two readable panels do not fit. Avoid double-counting safe areas. Scrollers and fixed actions must clear the occupied edge and leave their final controls reachable.

Preserve the native material and emphasis described above when changing placement: shared root Glass, regular untinted action Glass, semantic icon colors, and clear fallback on unsupported platforms. Retain typography, dark appearance, increased contrast, Reduce Motion, and Reduce Transparency. Generated blur, painted gradients, and a React Native `View` do not prove native Liquid Glass.

Geometry changes are layout changes, not new navigation or work sessions. Keep route keys and Back-stack state, recording and transcription jobs, in-flight AI requests, drafts, provider/evidence selection, scroll position, and deletion undo with their existing owners. Preserve SQLCipher storage, provenance, selected evidence scope, and explicit transmission consent. A wider view must not fetch or transmit additional records merely because another panel is visible.

System permission dialogs, authentication, sharing, alerts, and sheets remain part of screen coverage. Anchor applicable presentations to the current window and preserve cancellation and dismissal behavior. Permission-request completion does not prove HealthKit read access, and local backup preparation does not prove iCloud backup completion.

Design references use synthetic examples. Compare each adapted screen with authentic app captures and exercise its actual primary action, keyboard, resizing, navigation, settings, and relevant system presentation. Mockups and component tests do not replace native interaction evidence. Record that evidence with the owning implementation change, outside this reusable guide.

## Screen composition patterns

Use these compositions for the corresponding flows. Preserve heading hierarchy, spacing, grouping, icon proportions, and action placement when adapting a screen to its content.

| Screen                  | Required composition                                                                                                                                                                                                         | Implementation boundary                                                                                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Calendar classification | Large heading and subtitle, selected-AI card, one full-width import action, automatic classification of every upcoming event, grouped medical appointment rows with saved status and detail chevrons, secondary manual entry | [`MedicalAppointmentReviewView`](apps/mobile/src/medicalAppointments/MedicalAppointmentReviewView.tsx)                                                                                                                         |
| Recording               | Heading and subtitle, prominent microphone, large timer, real waveform, consent row, and paired pause/save controls                                                                                                          | [`RecordingSessionPanel`](apps/mobile/src/recording/RecordingSessionPanel.tsx), [`RecordingWaveform`](apps/mobile/src/recording/RecordingWaveform.tsx), [`RecordingControls`](apps/mobile/src/recording/RecordingControls.tsx) |
| AI selection            | Heading and explanation, grouped local/ChatGPT choices, brand symbols, selected radio state, accessible pending selection, and reachable bottom confirmation                                                                 | [`ProviderSelectionScreen`](apps/mobile/src/providers/selection/ProviderSelectionScreen.tsx), [`ProviderSelectionOptionCard`](apps/mobile/src/providers/selection/ProviderSelectionOptionCard.tsx)                             |
| Record conversation     | Heading and provider card, right-aligned user bubbles, readable assistant responses, source cards, and an anchored multiline composer with a send/stop control                                                               | [`ConversationScreen`](apps/mobile/src/ragConversation/ConversationScreen.tsx), [`ConversationMessage`](apps/mobile/src/ragConversation/ConversationMessage.tsx)                                                               |

Use the shared dynamic palette, 24pt content-side spacing, and a hierarchy with approximately 30pt screen headings, 16pt body text, and 14pt supporting text. These values apply to these screen patterns rather than a global token API. Preserve their hierarchy when text scales or the keyboard opens.

Ordinary iPhone contextual navigation places Back at the left and Home at the right as separate regular Liquid Glass buttons without selected-tab emphasis. Keep 48pt-high targets, a compact 64pt Home control, and a visible gap between Home and the primary task action. Preserve the 22pt home glyph, 11pt contextual home label, and 12pt root-tab label. Use the adaptive-layout contract above for Duo placement and hidden labels. Persistent selection belongs only to root tabs. Animate changes in bar content and continuous root selection movement from the current presentation, so rapid navigation can interrupt smoothly. Reduce Motion settles the final state without movement. Render controls as interactive components rather than flattened images.

Runtime records, model names, availability, progress, and errors must be real. Waveform samples must come from microphone metering and represent silence and pause accurately. The calendar import action classifies all events in the displayed date range and automatically saves validated medical appointments. Inspecting an imported result only expands its explanation. External literature belongs to the conversation RAG flow, with exact-query consent, provenance, citations, and failure handling preserved.

## Accessibility and visual settings

- Give buttons, inputs, and rows accessible names, roles, and states that describe their actual behavior. Mark headings as headers and errors as alerts.
- Let enclosing controls convey the meaning of decorative symbols. Pair state colors with text, symbols, or selection shapes.
- Check that headings, buttons, inputs, and final scrolling content remain visible with large text.
- Inspect light and dark appearances and ensure text on translucent surfaces remains readable against its background.
- Preserve meaning and operability with increased contrast and Reduce Transparency. Native Glass follows system material while the JavaScript fallback uses explicit colors; verify both surfaces where applicable.
- Captures prove visible layout only. VoiceOver speech, touch targets, save/cancel behavior, and accessibility-setting responses need direct runtime checks of those behaviors.

## New-screen checklist

- Are colors expressed through semantic `appColors` tokens?
- Are heading, body, and supporting roles distinct and unclipped at large text sizes?
- Are empty, loading, error, disabled, selected, and destructive states represented?
- Do controls have accessible names, roles, and states, with touch targets of at least 44pt?
- Do safe areas, bottom or right navigation, system-reserved regions, and the keyboard leave final content and primary actions accessible?
- Has the running screen been inspected in light, dark, and large-text modes, and where relevant, increased contrast and Reduce Transparency?
- Are design references compared with authentic app captures, and are interaction and accessibility claims backed by checks recorded in the implementation PR or issue?

### Lint enforcement

The local [`eslint-plugin-orot-design`](apps/mobile/eslint/eslint-plugin-orot-design) rules run as errors in `pnpm lint` for `apps/mobile/src` and `App.tsx`, outside tests and test support:

- `no-raw-color-literals`: HEX, `rgb()`/`hsl()` and CSS named colors outside `appColors.ts`. `transparent`, `none`, `currentColor`, `PlatformColor` and a black `shadowColor` are allowed.
- `no-low-contrast-text-color`: text foregrounds that fail 4.5:1, such as `primary`, `primaryAction`, `dangerAction`, `green`, `pink`, `purple` and surface tokens, and `onPrimary`/`onDanger` on any background other than their own `primaryAction`/`dangerAction` fill.
- `no-raw-rn-text` and `no-raw-rn-button`: use `AppText` and `AppButton` variants instead of React Native `Text`, `Button` and `Touchable*`, whether imported, aliased, required or used through a namespace such as `RN.Text`.
- `no-dynamic-type-clamping`: no `allowFontScaling={false}` and no `maxFontSizeMultiplier` below 2 unless a wrapper forwards the caller's value.
- `require-pressable-accessibility-role`: every `Pressable` declares a non-empty `accessibilityRole` or `role` (not `undefined`, `null` or `""`), unless it is hidden with `accessible={false}`.

- `no-direct-app-color-palettes`: only `appColors.ts` imports, reads or destructures `appColorPalettes`; use `appColors` or the resolved color API instead.
- `no-raw-font-size`, `no-raw-border-radius` and `no-raw-spacing`: numeric `fontSize`/`lineHeight`, `border*Radius` and padding, margin or gap values must use the shared tokens, including literals inside `as`/`satisfies`, conditional branches and `??`/`||` fallbacks. Zero, absolute offsets and expressions built from identifiers pass. These three rules are on for the directories already migrated to tokens and widen as each area moves.

A justified exception uses `// eslint-disable-next-line orot-design/<rule> -- <reason with the contrast or accessibility basis>`. Suppressions without a reason, blanket disables, and unused directives fail lint.

### Native Glass icon actions

Conversation history/new, photo and voice controls, summary history and recording
controls use `GlassIconButton`, backed by UIKit `UIButton.Configuration.glass()`
on iOS 26 and later. UIKit owns touch highlighting, capsule geometry and disabled
state; React passes semantic labels, hints and callbacks without a passive Glass
view or a second touch overlay. Targets retain their existing 44pt or larger
size. Do not apply opacity below 1 or clipping masks to Glass ancestors. A
filled, opaque system control is used on earlier iOS and with Reduce Transparency.
The non-iOS fallback remains a React Native control, not Liquid Glass.

The floating profile and text-entry field retain decorative material backings;
the containing profile edit action remains separate from the name material. The Dots-style profile fade is a separate background gradient, not
a Liquid Glass implementation. The adaptive root rail is custom UIKit navigation
with native material and a custom selection transition, not a system UITabBar;
these distinctions must remain explicit in design validation.

### Sidebar action rhythm

Equal contextual rail actions in one group use 48pt targets with a 12pt
(`appSpacing.md`) inter-button gap, for a 60pt center-to-center pitch. The
same fit and gap apply to route controls, photo viewers and confirmation
sheets on either physical rail edge. This matches the existing UIKit
contextual stack. A flexible spacer only adds a fixed interval when it splits
real groups; it adds none at the outer edges of a single group. Native and
fallback page actions use the same measured anchor and 18pt glyph scale. The
separate root destination capsule keeps its existing
52pt targets and 2pt gap; Back, between-group spacing, and compact and bottom
controls retain their existing treatment.

### Surface audit coverage

The shared borderless rule applies to root Settings groups and their privacy, backup, notification, reminder, calendar-sync and integration information cards; Records capture/material headers and recording playback/selection-summary groups; Overview summary and metric-selection panels; Conversation activity and saved-output cards; and Calendar month, quick-action and event shells. These containers already have semantic surface fills, spacing, labels or symbols, so an enclosing line does not carry an additional state.

Calendar event stripes and the explicit next-visit badge remain; internal row dividers distinguish dense lists without framing every group. Neither checkboxes nor their checked state are removed from Overview. Recording controls, consent/recovery messages, disabled states, input boundaries and destructive confirmation continue to own their original behavior. Conversation activity dots remain decorative and honor Reduce Motion.

This inventory does not close the screen audit: medical document/review forms, Health Records category/detail cards, appointment editors, assistant-appearance selection, saved-memory detail work and inference-disclosure surfaces still need individual review. Do not treat a borderless root page as proof that every destination or accessibility mode has been validated.

### Health record surface follow-up

Health Records category summaries and saved observation or medication-dose rows use their existing filled backgrounds without redundant enclosing outlines. This applies only to non-interactive outer containers. Category detail/retry buttons, internal dividers, selection and filter outlines, editable controls, warning text, exact values, provenance and dose status remain unchanged.

Synthetic 320pt simulator observation compared these four containers before and after in light and dark appearance. The maximum-text check covered the first category heading and detail action only; lower rows, actual gestures, VoiceOver, Increased Contrast and Reduce Transparency are not established by this focused observation. The check reused an existing React Native native host with the changed JavaScript, not a fresh full-app build or user records. Component regressions cover category navigation, saved values, unchanged dose status and error/retry behavior. This remains partial coverage of the wider destination audit.

### Filled review surfaces

Border cleanup preserves every existing card and section background. Review cards for AI feature entries, daily coverage, disease summaries, transcripts, saved medical documents, visit questions and medication summaries use their existing filled surfaces without decorative enclosing outlines. Selection rings, editable input boundaries, photo controls, consent disclosures and internal dividers remain unchanged. The memory list keeps its filled section independently of list/detail navigation.

### Destination review follow-up

Appointment candidate groups follow the same filled-surface rule: candidate backgrounds and rounded clipping provide the outer grouping, while each occurrence retains its internal divider, date, classification badge, saved state and 44pt disclosure control. Only the redundant enclosing stroke is removed. Calendar input, consent, destructive confirmation and warning behavior are unchanged.

The destination inventory remains partial. Appearance selection rings and the name-input boundary communicate state or editing and remain. Saved-memory list and detail currently render without the unused `entry` style, so its declared border is not evidence of a visible defect and is not changed. Medical-document photo/selection controls and inference-consent boundaries remain functional exceptions. Synthetic native observation compared baseline and changed appointment rows in a 320pt viewport in light and dark appearance. Maximum Dynamic Type exposed an existing collapsed title column; the heading now wraps its badge while reserving readable title width. The changed maximum-size view showed the title, date, badge, chevron, saved state and divider without overlap. These observations reused an existing React Native simulator host with exact changed JavaScript and programmatic outer-scroll positioning; they do not establish a fresh full-app build, physical-device behavior, actual swipe or VoiceOver coverage. This follow-up does not close the wider screen audit.
