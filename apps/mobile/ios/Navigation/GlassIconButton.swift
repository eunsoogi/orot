import React
import UIKit

/// A standard UIKit glass control owns highlighting, disabled state and the accessible hit target.
final class GlassIconButton: UIButton {
    /// Shrink the visible material and glyph only; UIButton keeps its full accessible bounds.
    @objc var visualScale: CGFloat = 1 {
        didSet { configure() }
    }

    /// Opt-in only: generic glass controls and the native selector keep their existing styling.
    @objc var navigationAction: NSDictionary? {
        didSet {
            updateSelection()
            configure()
        }
    }

    private var neutralSelection: Bool {
        navigationAction?["neutralSelection"] as? Bool == true
    }

    /// UIKit's selected configuration can add a tint even without an explicit tintColor.
    private func updateSelection() {
        isSelected = actionSelected && !neutralSelection
        if actionSelected {
            accessibilityTraits.insert(.selected)
        } else {
            accessibilityTraits.remove(.selected)
        }
    }

    private var configuredSize = CGSize.zero

    override func layoutSubviews() {
        if configuredSize != bounds.size {
            configure()
        }
        super.layoutSubviews()
    }

    @objc var symbolName = "" {
        didSet { configure() }
    }

    @objc var actionLabel = "" {
        didSet { accessibilityLabel = actionLabel }
    }

    @objc var actionHint = "" {
        didSet { accessibilityHint = actionHint.isEmpty ? nil : actionHint }
    }

    @objc var actionTestID = "" {
        didSet { accessibilityIdentifier = actionTestID }
    }

    @objc var disabled = false {
        didSet { isEnabled = !disabled && (selector == nil || menu != nil) }
    }

    @objc var actionSelected = false {
        didSet { updateSelection() }
    }

    @objc var busy = false {
        didSet { accessibilityValue = (selector?["value"] as? String) ?? (busy ? NSLocalizedString("action.busy", tableName: "NativeInterfaceCopy", comment: "Accessible busy state") : nil) }
    }

    @objc var onGlassIconPress: RCTDirectEventBlock?
    @objc var onMenuChoice: RCTDirectEventBlock?
    @objc var selector: NSDictionary? {
        didSet {
            guard selector != oldValue else { return }
            selectionRevision &+= 1
            updateSelectionMenu()
            configure()
        }
    }

    private var selectionRevision = 0

    /// This UIKit control anchors the system popup over the visible React row.
    /// A changed descriptor or retired control cannot select a stale menu item.
    private func updateSelectionMenu() {
        guard let selector else {
            menu = nil
            showsMenuAsPrimaryAction = false
            return
        }
        let revision = selectionRevision
        let choices = selector["choices"] as? [[String: Any]] ?? []
        let actions = choices.compactMap { choice -> UIAction? in
            guard let id = choice["id"] as? String,
                  let title = choice["label"] as? String else { return nil }
            let blocked = choice["disabled"] as? Bool == true
            return UIAction(
                title: title,
                attributes: blocked ? .disabled : [],
                state: choice["checked"] as? Bool == true ? .on : .off,
            ) { [weak self] _ in
                guard let self, !blocked, isEnabled,
                      window?.windowScene?.activationState == .foregroundActive,
                      revision == selectionRevision else { return }
                onMenuChoice?(["id": id])
            }
        }
        menu = actions.isEmpty ? nil : UIMenu(children: actions)
        showsMenuAsPrimaryAction = menu != nil
        accessibilityValue = selector["value"] as? String
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        // A directly initialized UIButton subclass must expose its own accessible action.
        isAccessibilityElement = true
        addAction(UIAction { [weak self] _ in
            guard let self, isEnabled, selector == nil else { return }
            onGlassIconPress?([:])
        }, for: .touchUpInside)
        configure()
        NotificationCenter.default.addObserver(self, selector: #selector(configure),
                                               name: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Created by its view manager")
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    /// Use system configuration rather than a passive effect below a separately implemented button.
    /// Generic controls keep their existing system fallback; navigation opts into a clear one.
    @objc private func configure() {
        configuredSize = bounds.size
        if selector != nil {
            configuration = .plain()
            isEnabled = !disabled && menu != nil
            return
        }
        let scale = visualScale.isFinite ? max(0.5, min(1, visualScale)) : 1
        let action = neutralSelection ? nil : navigationAction.flatMap { NavigationActionDescriptor($0) }
        var canUseGlass = false
        if #available(iOS 26.0, *) {
            canUseGlass = !UIAccessibility.isReduceTransparencyEnabled
        }
        var config: UIButton.Configuration
        if action != nil {
            config = NavigationActionTone.configuration(for: canUseGlass ? .glass : .plain)
        } else if #available(iOS 26.0, *), canUseGlass {
            config = .glass()
        } else {
            config = .filled()
            config.baseBackgroundColor = .secondarySystemBackground
        }
        config.background.backgroundInsets = NSDirectionalEdgeInsets(
            top: bounds.height * (1 - scale) / 2, leading: bounds.width * (1 - scale) / 2,
            bottom: bounds.height * (1 - scale) / 2, trailing: bounds.width * (1 - scale) / 2,
        )
        config.cornerStyle = .capsule
        config.contentInsets = .zero
        config.baseForegroundColor = action.map { NavigationActionTone.foregroundColor(for: $0, clearChrome: true) } ?? .label
        // UIKit's disabled tint must not replace the shared destructive glyph hue.
        if let action, action.destructive {
            config.imageColorTransformer = UIConfigurationColorTransformer { _ in
                NavigationActionTone.contentColor(for: action)
            }
        }
        // Settings must stay neutral without imposing tint on semantic navigation glyphs.
        tintColor = neutralSelection ? .label : nil
        if symbolName.isEmpty, let action {
            config.title = action.label
        } else {
            config.image = UIImage(systemName: symbolName, withConfiguration: AppSymbolSizing.configuration(pointSize: AppSymbolSizing.compactPointSize * scale))
        }
        configuration = config
        isEnabled = !disabled
    }
}

@objc(GlassIconButtonManager)
final class GlassIconButtonManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        GlassIconButton(frame: .zero)
    }
}
