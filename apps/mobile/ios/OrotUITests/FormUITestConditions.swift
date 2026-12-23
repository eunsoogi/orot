import UIKit
import XCTest

@MainActor
enum FormUITestConditions {
    /// React Native backs multiline TextInput with UITextView; query that role instead of scanning every accessibility element.
    static func multilineInput(_ app: XCUIApplication, identifier: String) -> XCUIElement {
        app.textViews.matching(identifier: identifier).firstMatch
    }

    /// AX can mark a keyboard-covered control hittable; require measured viewport containment before a tap.
    @discardableResult
    static func reveal(_ target: XCUIElement, in app: XCUIApplication, scrollID: String, towardTop: Bool = false, horizontalPosition: CGFloat = 0.5, requireHittable: Bool = true, maximumScrollFraction: CGFloat = 0.45, avoiding: XCUIElement? = nil, keyboardMayBeVisible: Bool = true, editorGesturePanel: XCUIElement? = nil, observeFocusGesture: ((String, CGRect?) -> Void)? = nil, scrollObservation: FormScrollObservation? = nil) -> CGRect? {
        let scroll = UITestConditions.element(app, scrollID)
        return reveal(target, in: app, scroll: scroll, towardTop: towardTop, horizontalPosition: horizontalPosition, requireHittable: requireHittable, maximumScrollFraction: maximumScrollFraction, avoiding: avoiding, keyboardMayBeVisible: keyboardMayBeVisible, editorGesturePanel: editorGesturePanel, observeFocusGesture: observeFocusGesture, scrollObservation: scrollObservation)
    }

    /// Nested footer content has a smaller native ScrollView than its tagged outer container. Callers can supply that observed viewport without changing existing tagged-scroll callers.
    @discardableResult
    static func reveal(_ target: XCUIElement, in app: XCUIApplication, scroll: XCUIElement, towardTop: Bool = false, horizontalPosition: CGFloat = 0.5, requireHittable: Bool = true, maximumScrollFraction: CGFloat = 0.45, focusedKeyboardFrame: CGRect? = nil, focusedViewport: CGRect? = nil, avoidTarget: Bool = false, referenceSize: CGSize? = nil, avoiding: XCUIElement? = nil, keyboardMayBeVisible: Bool = true, editorGesturePanel: XCUIElement? = nil, observeFocusGesture: ((String, CGRect?) -> Void)? = nil, stopAfterFirstFocusDrag: Bool = false, observeFirstDrag: ((CGRect, CGRect, CGRect?, [CGRect], CGVector, CGVector) -> Void)? = nil, scrollObservation: FormScrollObservation? = nil, windowResolver: (() -> XCUIElement?)? = nil, readingEdgeBottom: Bool? = nil, observeReadingEdge: ((FormScrollGeometry.ReadingObservation) -> Void)? = nil, multilineTouchBand: Bool = false) -> CGRect? {
        XCTAssertTrue(UITestConditions.exists(scroll))
        var lastObservation = ""
        // Observe the last scroll too; otherwise a control revealed by the final allowed gesture is reported missing.
        for attempt in 0 ... 16 {
            let keyboard = keyboardMayBeVisible ? app.keyboards.firstMatch : nil // Read-only stages skip this global AX snapshot.
            guard let window = windowResolver == nil ? FormWindowOwnership.resolve(app, scroll: scroll, target: target) : windowResolver?() else { return nil }
            let applicationFrame = window.frame
            // AX can include the Duo action rail in the scroll frame. A recording editor drag must also fit its primary panel.
            let panelFrame = editorGesturePanel.map { $0.exists ? $0.frame : CGRect.null }
            let scrollFrame = panelFrame.map(scroll.frame.intersection) ?? scroll.frame
            let keyboardFrame = keyboard?.exists == true ? keyboard?.frame : nil
            let targetFrame = target.exists ? target.frame : nil
            let unobstructedFrame = unobstructedScrollFrame(scrollFrame, target: targetFrame, in: app, excluding: target.exists ? target.identifier : nil)
            lastObservation = "target=\(String(describing: targetFrame)), scroll=\(scrollFrame), panel=\(String(describing: panelFrame)), application=\(applicationFrame), keyboard=\(String(describing: keyboardFrame))"
            guard let geometry = FormScrollGeometry.current(application: applicationFrame, scroll: unobstructedFrame, keyboard: keyboardFrame, input: nil, referenceSize: referenceSize, reservedKeyboard: focusedKeyboardFrame) else { XCTFail("The form has no finite visible viewport: application=\(applicationFrame), scroll=\(scrollFrame), keyboard=\(String(describing: keyboardFrame))"); return nil }
            lastObservation += ", usableViewport=\(geometry.viewport), focusedViewport=\(String(describing: focusedViewport))"
            let projectedFrame = targetFrame.map { frame -> CGRect in
                if multilineTouchBand {
                    return FormScrollGeometry.leadingTranscriptTouchBand(frame, isTextView: target.elementType == .textView)
                }
                return readingEdgeBottom.map { geometry.readingBounds(frame, bottom: $0) } ?? frame
            }
            if let projectedFrame, geometry.contains(projectedFrame, referenceSize: referenceSize), !requireHittable || target.isHittable {
                if readingEdgeBottom != nil, let targetFrame {
                    observeReadingEdge?(FormScrollGeometry.ReadingObservation(frame: targetFrame, geometry: geometry))
                }
                // Reuse this exact successful observation if focus later clips the AX frame.
                return projectedFrame
            }
            scrollObservation?.observed(projectedFrame, completedSteps: attempt)
            if attempt == 16 {
                observeFocusGesture?("reveal-exhausted", focusedKeyboardFrame)
                break
            }
            let position: CGFloat?
            let excludedFrame = avoiding.map(\.frame)
            if let excludedFrame {
                // A post-edit button can be covered while the drag origin lies inside its wider editor.
                // Reobserve that known editor after each gesture; its own scrolling must not consume the form drag.
                lastObservation += ", excluded=\(excludedFrame)"
                position = geometry.horizontalPosition(outside: excludedFrame)
            } else {
                position = avoidTarget || focusedKeyboardFrame != nil ? projectedFrame.flatMap { geometry.horizontalPosition(outside: $0) } : horizontalPosition
            }
            let proposed = excludedFrame.flatMap { editor in
                editorGesturePanel != nil ? geometry.gestureOutsideEditor(editor, target: projectedFrame, towardTop: towardTop, maximumScrollFraction: maximumScrollFraction) : nil
            } ?? position.flatMap { geometry.gesture(target: projectedFrame, towardTop: towardTop, horizontalPosition: $0, maximumScrollFraction: maximumScrollFraction, verticalBounds: excludedFrame) }
            let editor = excludedFrame ?? (avoidTarget || focusedKeyboardFrame != nil ? projectedFrame : nil)
            guard let gesture = FormDragStart.clear(proposed, in: geometry, of: try? window.snapshot(), outside: editor) else { XCTFail("The form gesture has invalid coordinates or no start outside a floating control: \(lastObservation)"); return nil }
            let gestureReference = (projectedFrame, geometry.viewport)
            // Anchor to the observed application window, so XCTest cannot re-resolve a disappearing scroller as the coordinate origin.
            let origin = window.coordinate(withNormalizedOffset: .zero)
            let start = origin.withOffset(gesture.start)
            let end = origin.withOffset(gesture.end)
            // Slow down only for an intersecting target; containment and the gesture budget still apply.
            let velocity: XCUIGestureVelocity = gestureReference.0.map { gestureReference.1.intersects($0) } == true ? .slow : .default
            if stopAfterFirstFocusDrag {
                print("Journal single focus drag start=\(gesture.start), end=\(gesture.end), velocity=\(velocity)")
            }
            XCTContext.runActivity(named: "Measured form scroll \(attempt + 1): \(lastObservation)") { _ in
                // Observe the same reserved boundary around the existing gesture, without changing its coordinates or budget.
                observeFocusGesture?("before-scroll-\(attempt + 1)", focusedKeyboardFrame)
                observeFirstDrag?(applicationFrame, gestureReference.1, gestureReference.0, [], gesture.start, gesture.end)
                FormScrollObservation.around(scrollObservation, step: attempt + 1, target: gestureReference.0,
                                             start: CGPoint(x: gesture.start.dx + applicationFrame.minX, y: gesture.start.dy + applicationFrame.minY),
                                             end: CGPoint(x: gesture.end.dx + applicationFrame.minX, y: gesture.end.dy + applicationFrame.minY))
                {
                    start.press(forDuration: 0.05, thenDragTo: end, withVelocity: velocity, thenHoldForDuration: 0)
                }
                observeFocusGesture?("after-scroll-\(attempt + 1)", focusedKeyboardFrame)
            }
            // Opt-in measurement ends after this unchanged gesture; nil prevents refocus, editing, or another loop iteration.
            if stopAfterFirstFocusDrag || observeFirstDrag != nil {
                observeFocusGesture?("single-observation-complete", focusedKeyboardFrame)
                return nil
            }
        }
        XCTFail("Control did not enter the measured form viewport: \(lastObservation)")
        return nil
    }

    /// Require both bands of the same passive AX frame; this is not a VoiceOver or visible-copy assertion.
    static func readingEdgesReachable(_ target: XCUIElement, app: XCUIApplication, page: XCUIElement, scroll: XCUIElement) -> Bool {
        guard target.exists else { return false }
        let identifier = target.identifier
        var samples: [FormScrollGeometry.ReadingObservation] = []
        for bottom in [false, true] {
            guard reveal(target, in: app, scroll: scroll, requireHittable: false, windowResolver: {
                guard scroll.descendants(matching: .any).matching(identifier: identifier).count == 1 else { return nil }
                return FormWindowOwnership.resolve(app, scroll: page, target: target)
            }, readingEdgeBottom: bottom, observeReadingEdge: { samples.append($0) }) != nil else { return false }
        }
        return samples.count == 2 && FormScrollGeometry.provesReadingEdgeReach(top: samples[0], bottom: samples[1])
    }

    /// Return exposure/edit failure so guarded callers stop before another field or a missing keyboard action.
    @discardableResult
    static func replace(_ input: XCUIElement, with text: String, in app: XCUIApplication, scrollID: String, observeCursorTap: ((String) -> Void)? = nil, observeFocusGesture: ((String, CGRect?) -> Void)? = nil, stopAfterFirstFocusDrag: Bool = false, observeInput: ((EncounterInputObservation.Phase) -> Void)? = nil, useNativeSelectAllMenu: Bool = false) -> Bool {
        let replaceStartedAt = ProcessInfo.processInfo.systemUptime
        defer { recordTiming("replace-total", since: replaceStartedAt) }
        // Pass measured closures as explicit arguments so Swift binds `else` to each guard statement.
        guard let reference = measure("reveal", { reveal(input, in: app, scrollID: scrollID, observeFocusGesture: observeFocusGesture) }) else { return false }
        let current = measure("value-read") { input.value as? String ?? "" }
        observeFocusGesture?("before-focus-tap", nil)
        measure("field-tap") { input.tap() }
        observeFocusGesture?("after-focus-tap", nil)
        guard measure("focused-input", {
            exposeFocusedInput(input, referenceSize: reference.size, in: app, scrollID: scrollID, observeFocusGesture: observeFocusGesture, stopAfterFirstFocusDrag: stopAfterFirstFocusDrag)
        }) != nil else { return false }
        let shouldReplace = if current.isEmpty {
            false
        } else {
            measure("placeholder-read") { current != input.placeholderValue }
        }
        if shouldReplace {
            // Keep Command-A for unrelated forms. The date fixture verifies the full native selection;
            // appointment edits retain the observed system Select All action.
            observeCursorTap?("before-select-all")
            observeInput?(.beforeSelect)
            if useNativeSelectAllMenu {
                guard AppointmentTextSelectionUITestConditions.selectAll(input, in: app, measure: measure) else { return false }
            } else {
                measure("select-existing") { app.typeKey("a", modifierFlags: .command) }
            }
            observeInput?(.afterSelect)
            observeCursorTap?("after-select-all")
            // One native delete replaces the selection; exact-empty rejects a missed selection without retrying.
            observeInput?(.beforeDelete)
            measure("delete-existing") { app.typeText(XCUIKeyboardKey.delete.rawValue) }
            observeInput?(.afterDelete)
            guard measure("exact-empty", { exactValue(input, equals: "") }) else { return false }
            observeInput?(.afterEmptyAssertion)
        }
        if !text.isEmpty {
            // Controlled fields can drop batched input, so preserve per-character synchronization.
            // Type through the app's focused control to avoid resolving this changing field query per Character.
            // The exact-value assertion below remains the sole outcome check; no corrective edit follows.
            observeInput?(.beforeType)
            measure("type-characters") {
                for character in text {
                    app.typeText(String(character))
                }
            }
            observeInput?(.afterType)
        }
        let result = measure("exact-value") { exactValue(input, equals: text) }
        observeInput?(.afterValueAssertion)
        return result
    }

    /// Keep timing diagnostic-only; step names and durations exclude field text and identifiers.
    private static func measure<T>(_ step: String, _ operation: () -> T) -> T {
        let startedAt = ProcessInfo.processInfo.systemUptime
        defer { recordTiming(step, since: startedAt) }
        return operation()
    }

    private static func recordTiming(_ step: String, since startedAt: TimeInterval) {
        let elapsedMs = Int(((ProcessInfo.processInfo.systemUptime - startedAt) * 1000).rounded())
        print("OROT_FORM_UI_TIMING {\"step\":\"\(step)\",\"elapsedMs\":\(elapsedMs)}")
    }

    /// Native buttons and the floating composer overlay consume touches; transparent dock gaps pass through. An explicitly targeted control must not occlude itself.
    private static func navigationControlFrames(_ app: XCUIApplication, excluding identifier: String?) -> [CGRect] {
        let bar = UITestConditions.element(app, "navigation-action-bar-overlay")
        var frames = bar.exists ? bar.descendants(matching: .button).allElementsBoundByIndex
            .filter { $0.exists && $0.isHittable && (identifier == nil || identifier?.isEmpty == true || $0.identifier != identifier) }.map(\.frame) : []
        let composerID = "conversation-floating-composer-overlay"
        let composer = UITestConditions.element(app, composerID)
        if composer.exists {
            let isTarget = identifier == composerID || (identifier.map { !$0.isEmpty && composer.descendants(matching: .any).matching(identifier: $0).firstMatch.exists } ?? false)
            if let overlay = FormScrollGeometry.floatingComposerOcclusion(composer.frame, targetIsOverlayOrDescendant: isTarget) {
                frames.append(overlay)
            }
        }
        return frames
    }

    /// Bottom content padding permits scrolling past the floating bar; it does not make covered input pixels readable. The top assistant identity can stay in the tree behind a sheet, so it counts only while it can take a touch.
    static func unobstructedScrollFrame(_ scroll: CGRect, target: CGRect?, in app: XCUIApplication, excluding identifier: String? = nil, controls: [CGRect]? = nil) -> CGRect {
        let usable = FormScrollGeometry.unobstructedScrollFrame(scroll, target: target, controls: controls ?? navigationControlFrames(app, excluding: identifier))
        let identity = UITestConditions.element(app, "assistant-floating-identity")
        guard let target, identity.exists else { return usable }
        let cleared = FormScrollGeometry.scrollFrame(usable, below: identity.frame, for: target, targetBelongsToIdentity: identifier.map { !$0.isEmpty && ($0 == identity.identifier || identity.descendants(matching: .any).matching(identifier: $0).firstMatch.exists) } ?? false)
        return cleared == usable || identity.isHittable ? cleared : usable
    }

    /// Reserve the current keyboard boundary before revealing a focused form input.
    static func exposeFocusedInput(_ input: XCUIElement, referenceSize: CGSize, in app: XCUIApplication, scrollID: String, observeFocusGesture _: ((String, CGRect?) -> Void)?, stopAfterFirstFocusDrag _: Bool = false) -> (application: CGRect, input: CGRect)? {
        let keyboard = app.keyboards.firstMatch
        // A hardware keyboard can leave no software keyboard. Observe presence without waiting for one to appear.
        let keyboardFrame = keyboard.exists ? keyboard.frame : nil
        let scroll = UITestConditions.element(app, scrollID)
        guard let window = FormWindowOwnership.resolve(app, scroll: scroll, target: input) else { return nil }
        let applicationFrame = window.frame
        let scrollFrame = scroll.frame
        let inputFrame = input.frame
        let unobstructedFrame = unobstructedScrollFrame(scrollFrame, target: inputFrame, in: app, excluding: input.identifier)
        guard let geometry = FormScrollGeometry.current(application: applicationFrame, scroll: unobstructedFrame, keyboard: keyboardFrame, input: nil, referenceSize: referenceSize) else { XCTFail("The focused input has no finite keyboard viewport"); return nil }
        // Record the frames already queried by containment, without another AX read or private input value.
        // Native activity timestamps pair these observations with the existing test video if editing fails.
        XCTContext.runActivity(named: "Focused form viewport: application=\(applicationFrame), scroll=\(scrollFrame), keyboard=\(String(describing: keyboardFrame)), input=\(String(describing: inputFrame)), viewport=\(geometry.viewport), referenceSize=\(referenceSize)") { _ in }
        if let keyboardFrame, !geometry.contains(inputFrame, referenceSize: referenceSize) {
            guard let reservation = geometry.keyboardReservation(keyboardFrame, for: inputFrame, referenceSize: referenceSize) else { XCTFail("The focused input has no finite occlusion boundary"); return nil }
            // Preserve the original keyboard reservation during the generic form reveal.
            guard reveal(input, in: app, scroll: scroll, towardTop: inputFrame.minY <= geometry.viewport.minY, focusedKeyboardFrame: reservation, referenceSize: referenceSize) != nil else { return nil }
            input.tap()
        }
        let actualKeyboardFrame = keyboard.exists ? keyboard.frame : nil
        guard let actualWindow = FormWindowOwnership.resolve(app, scroll: scroll, target: input) else { return nil }
        let actualApplicationFrame = actualWindow.frame
        let actualScrollFrame = scroll.frame
        let actualInputFrame = input.frame
        let actualUnobstructedFrame = unobstructedScrollFrame(actualScrollFrame, target: actualInputFrame, in: app, excluding: input.identifier)
        guard let actual = FormScrollGeometry(application: actualApplicationFrame, scroll: actualUnobstructedFrame, keyboard: actualKeyboardFrame) else { XCTFail("The refocused input has no finite keyboard viewport"); return nil }
        let contained = actual.contains(actualInputFrame, referenceSize: referenceSize)
        let hittable = contained && input.isHittable
        XCTContext.runActivity(named: "Refocused form viewport: application=\(actualApplicationFrame), scroll=\(actualScrollFrame), keyboard=\(String(describing: actualKeyboardFrame)), input=\(actualInputFrame), viewport=\(actual.viewport), referenceSize=\(referenceSize), contained=\(contained), hittable=\(hittable)") { _ in }
        guard contained, hittable else { XCTFail("The refocused input must fit the actual keyboard viewport before editing"); return nil }
        return (application: actualApplicationFrame, input: actualInputFrame)
    }

    private static func exactValue(_ input: XCUIElement, equals text: String) -> Bool {
        // Once native editing finishes and the app idles, compare the actual value without polling.
        let value = input.value as? String ?? ""
        let observed = text.isEmpty && value == input.placeholderValue ? "" : value
        XCTAssertEqual(observed, text, "The completed native edit must replace the entire input value")
        return observed == text
    }
}
