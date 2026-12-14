import React
import UIKit

/// A pass-through host keeps the native action aligned with the trailing edge of React's growing field.
@objc(ComposerGlassActionView)
final class ComposerGlassActionView: UIView {
    @objc var busy = false {
        didSet { update() }
    }

    @objc var disabled = false {
        didSet { update() }
    }

    @objc var actionLabel = "" {
        didSet { update() }
    }

    @objc var actionTestID = "" {
        didSet { update() }
    }

    @objc var sendBackgroundColor: UIColor? {
        didSet { update() }
    }

    @objc var sendForegroundColor: UIColor? {
        didSet { update() }
    }

    // React Native shares event types across managers; topPress is already a bubbling event.
    @objc var onComposerPress: RCTDirectEventBlock?
    private let button = UIButton(type: .system)
    private let icon = UIImageView()
    private let sendBacking = UIView()
    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
        private var typedSubmit: ComposerTypedSubmitBinding?
        private var typedDraft = ""
        private var typedDraftEligible = false

        @objc(applyTypedDraft:eligible:graphBusy:)
        func applyTypedDraft(_ draft: String, eligible: Bool, graphBusy: Bool) {
            typedSubmit?.updateDraft(draft, graphBusy: graphBusy)
            typedDraft = draft
            typedDraftEligible = eligible
        }
    #endif

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isAccessibilityElement = false
        button.translatesAutoresizingMaskIntoConstraints = false
        button.backgroundColor = .clear
        addSubview(button)
        // Tint just the action canvas; the field still owns the single native glass material.
        sendBacking.translatesAutoresizingMaskIntoConstraints = false
        sendBacking.isUserInteractionEnabled = false
        sendBacking.isAccessibilityElement = false
        sendBacking.layer.cornerRadius = 16
        button.addSubview(sendBacking)
        icon.translatesAutoresizingMaskIntoConstraints = false
        icon.contentMode = .scaleAspectFit
        icon.tintColor = .label
        icon.isUserInteractionEnabled = false
        icon.isAccessibilityElement = false
        button.addSubview(icon)
        button.tintColor = .label
        // The display canvas is outside UIButton.Configuration's image view, so mirror its state tint.
        button.configurationUpdateHandler = { [weak self] button in
            self?.updateIconTint(for: button)
        }
        NSLayoutConstraint.activate([
            button.trailingAnchor.constraint(equalTo: trailingAnchor),
            button.bottomAnchor.constraint(equalTo: bottomAnchor),
            button.widthAnchor.constraint(equalToConstant: 44),
            button.heightAnchor.constraint(equalToConstant: 44),
            sendBacking.widthAnchor.constraint(equalToConstant: 32),
            sendBacking.heightAnchor.constraint(equalTo: sendBacking.widthAnchor),
            sendBacking.centerXAnchor.constraint(equalTo: button.centerXAnchor),
            sendBacking.centerYAnchor.constraint(equalTo: button.centerYAnchor),
            icon.widthAnchor.constraint(equalToConstant: AppSymbolSizing.compactPointSize),
            icon.heightAnchor.constraint(equalToConstant: AppSymbolSizing.compactPointSize),
            icon.centerXAnchor.constraint(equalTo: button.centerXAnchor),
            icon.centerYAnchor.constraint(equalTo: button.centerYAnchor),
        ])
        button.addAction(UIAction { [weak self] _ in
            guard let self, !disabled else { return }
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
                if busy {
                    typedSubmit?.retireTurn()
                } else if typedDraftEligible, typedSubmit?.press(from: self, button: button, draft: typedDraft) == true {
                    return
                }
            #endif
            // Record only a fixed native delivery boundary; no prompt, label or view identifier.
            if busy {
                OrotProviderDiagnostics().report("rag", stage: "stop_native", outcome: "started")
            }
            onComposerPress?([:])
        }, for: .touchUpInside)
        update()
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
        /// Called by the private factory-owned conversation transport, not RN props.
        func installTypedSubmit(_ binding: ComposerTypedSubmitBinding?) {
            typedSubmit?.retireTurn()
            typedSubmit = binding
        }

        @objc nonisolated static func hasVerifiedTypedRuntime() -> Bool {
            LocalMedGemmaOrdinaryRuntime.explicitSelectionLinkageVerified
        }

        @objc static func makeTypedComposerContent() -> ComposerGlassActionView {
            ComposerGlassActionView()
        }

        @objc func disconnectTypedSubmit() {
            installTypedSubmit(nil)
        }

        @objc(bindTypedSubmitWithExecution:peerIsCurrent:receive:)
        func bindTypedSubmit(
            execution: ConversationExecutionModule,
            peerIsCurrent: @escaping (UIView) -> Bool,
            receive: @escaping (ComposerTypedNativeSubmission?) -> Void,
        ) {
            installTypedSubmit(.init(execution: execution, peerIsCurrent: peerIsCurrent, receive: receive))
        }

        override func willMove(toWindow newWindow: UIWindow?) {
            if newWindow !== window {
                installTypedSubmit(nil)
            }
            super.willMove(toWindow: newWindow)
        }

        override func willMove(toSuperview newSuperview: UIView?) {
            if newSuperview !== superview {
                installTypedSubmit(nil)
            }
            super.willMove(toSuperview: newSuperview)
        }

        override var isHidden: Bool {
            didSet {
                if isHidden {
                    installTypedSubmit(nil)
                }
            }
        }
    #endif

    /// The overlay consumes only button touches, letting other input gestures reach React's text field.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit is UIControl ? hit : nil
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Created by its view manager")
    }

    private func update() {
        var configuration = UIButton.Configuration.plain()
        configuration.contentInsets = .zero
        configuration.image = nil
        // Keep one uninterrupted field material behind the icon instead of layering a second Glass button.
        icon.image = UIImage(
            systemName: busy ? "stop.fill" : "arrow.up",
            withConfiguration: AppSymbolSizing.configuration(),
        )
        button.configuration = configuration
        button.isEnabled = !disabled
        sendBacking.isHidden = sendBackgroundColor == nil
        sendBacking.backgroundColor = sendBackgroundColor
        sendBacking.alpha = disabled ? 0.45 : 1
        button.accessibilityLabel = actionLabel
        button.accessibilityIdentifier = actionTestID
        updateIconTint(for: button)
    }

    private func updateIconTint(for button: UIButton) {
        if sendBackgroundColor != nil, let sendForegroundColor {
            icon.tintColor = sendForegroundColor
            icon.alpha = button.isEnabled ? 1 : 0.7
            return
        }
        icon.alpha = 1
        let stateConfiguration = button.configuration?.updated(for: button)
        let baseTint = stateConfiguration?.baseForegroundColor ?? button.tintColor ?? .label
        icon.tintColor = stateConfiguration?.imageColorTransformer?(baseTint) ?? baseTint
    }
}

@objc(ComposerGlassActionViewManager)
final class ComposerGlassActionViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        ComposerGlassActionView()
    }
}

@objc(ComposerGlassViewManager)
final class ComposerGlassViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        ComposerGlassSurfaceView()
    }
}
