import UIKit

/// The top buttons of a sheet that UIKit draws. It covers its host without taking
/// room, paint or touches: only the buttons themselves are seen and pressed.
final class FloatingTopActionRow: UIView {
    struct Action {
        let id: String
        let label: String
        let symbol: String
        let testID: String
        var primary = false
    }

    private(set) var buttons: [GlassIconButton] = []

    init(actions: [Action], press: @escaping (String) -> Void) {
        super.init(frame: .zero)
        buttons = actions.map { action in
            let button = GlassIconButton(frame: .zero)
            button.symbolName = action.symbol
            button.actionLabel = action.label
            button.actionTestID = action.testID
            // The tone of the same action on the side rail.
            button.navigationAction = [
                "id": action.id, "label": action.label, "primary": action.primary, "clearChrome": true,
            ]
            button.onGlassIconPress = { [weak self] _ in
                guard self?.isHidden == false else { return }
                press(action.id)
            }
            addSubview(button)
            return button
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = FloatingTopActionGeometry.frames(
            count: buttons.count, safe: safeAreaLayoutGuide.layoutFrame,
            line: FloatingTopActionGeometry.line(in: self), obstacles: FloatingTopActionGeometry.obstacles(in: self),
        )
        for (button, frame) in zip(buttons, frames) {
            button.frame = frame
        }
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        super.hitTest(point, with: event) as? UIControl
    }
}
