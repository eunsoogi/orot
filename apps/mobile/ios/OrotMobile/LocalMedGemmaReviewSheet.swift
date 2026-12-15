import UIKit

enum SetupIntent: Equatable {
    case download, prepare
}

enum SetupDecision {
    case prepare
}

/// Only the creating control receives the teardown handles for this sheet.
@MainActor
struct LocalMedGemmaReviewSheetHandle {
    let controller: UIViewController
    let closeIfOwned: () -> Void
    let invalidateAuthorization: () -> Void

    static func makePreparation(decision: @escaping (SetupDecision?) -> Void) -> Self {
        let sheet = LocalMedGemmaSetupReviewSheet(decision: decision)
        return Self(
            controller: sheet,
            closeIfOwned: { [weak sheet] in sheet?.closeIfOwned() },
            invalidateAuthorization: { [weak sheet] in sheet?.invalidateAuthorization() },
        )
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        static func makeLiterature(decision: @escaping (Bool) -> Void) -> Self {
            let sheet = LocalMedGemmaSetupReviewSheet(literatureDecision: decision)
            return Self(
                controller: sheet,
                closeIfOwned: { [weak sheet] in sheet?.closeIfOwned() },
                invalidateAuthorization: { [weak sheet] in sheet?.invalidateAuthorization() },
            )
        }
    #endif
}

/// UIKit's alert dismisses itself. This app-owned sheet instead validates the
/// native action while its exact presentation is still attached and frontmost.
private final class LocalMedGemmaSetupReviewSheet: UIViewController {
    private var decision: ((SetupDecision?) -> Void)?
    private let isPreparing: Bool
    private var literatureDecision: ((Bool) -> Void)?
    init(decision: @escaping (SetupDecision?) -> Void) {
        isPreparing = true
        self.decision = decision
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .formSheet
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        init(literatureDecision: @escaping (Bool) -> Void) {
            isPreparing = false
            self.literatureDecision = literatureDecision
            super.init(nibName: nil, bundle: nil)
            modalPresentationStyle = .formSheet
        }
    #endif

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Must be created by the native settings control")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        guard isPreparing else {
            let title = adaptiveLabel(String(localized: "Allow Europe PMC literature searches?"), style: .title2)
            title.accessibilityTraits.insert(.header)
            let body = adaptiveLabel(
                String(localized: "Orot sends public medical literature search terms to Europe PMC. It does not send your health records or entire conversation. This permission covers future MedGemma 2 literature searches until you clear permissions in Settings."),
                style: .body,
            )
            let accept = action(String(localized: "Allow literature searches"), selector: #selector(continueReview))
            let decline = action(String(localized: "Cancel"), selector: #selector(cancelReview))
            LocalMedGemmaReviewPresentation.installRows([title, body, accept, decline], in: view)
            return
        }
        let title = adaptiveLabel(LocalMedGemmaReviewPresentation.title, style: .title2)
        title.accessibilityTraits.insert(.header)
        let body = adaptiveLabel(LocalMedGemmaReviewPresentation.explanation, style: .body)
        let cancel = action(String(localized: "Cancel"), selector: #selector(cancelReview))
        let next = action(LocalMedGemmaReviewPresentation.nextAction, selector: #selector(continueReview))
        LocalMedGemmaReviewPresentation.installRows([title, body, next, cancel], in: view)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        decide(nil, dismiss: false)
    }

    func closeIfOwned() {
        guard presentingViewController != nil, presentedViewController == nil,
              !isBeingDismissed else { return }
        dismiss(animated: false)
    }

    @objc private func cancelReview() {
        decide(nil, dismiss: true)
    }

    @objc private func continueReview() {
        if !isPreparing {
            decideLiterature(true)
            closeIfOwned()
            return
        }
        decide(.prepare, dismiss: true)
    }

    func invalidateAuthorization() {
        decision = nil
        literatureDecision = nil
    }

    private func decide(_ result: SetupDecision?, dismiss: Bool) {
        decideLiterature(false)
        let callback = decision
        decision = nil
        callback?(result)
        if dismiss {
            closeIfOwned()
        }
    }

    private func decideLiterature(_ accepted: Bool) {
        let callback = literatureDecision
        literatureDecision = nil
        callback?(accepted)
    }

    private func adaptiveLabel(_ text: String, style: UIFont.TextStyle) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = .preferredFont(forTextStyle: style)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        return label
    }

    private func action(_ text: String, selector: Selector) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(text, for: .normal)
        button.titleLabel?.numberOfLines = 0
        button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        button.addTarget(self, action: selector, for: .touchUpInside)
        return button
    }
}
