import UIKit

enum SetupIntent: Equatable {
    case download, prepare
}

enum SetupDecision {
    case download(String), prepare
}

/// Only the creating control receives the teardown handles for this sheet.
@MainActor
struct LocalMedGemmaReviewSheetHandle {
    let controller: UIViewController
    let closeIfOwned: () -> Void
    let invalidateAuthorization: () -> Void

    static func make(
        intent: SetupIntent,
        mayOpenOfficialPage: @escaping () -> Bool,
        decision: @escaping (SetupDecision?) -> Void,
    ) -> Self {
        let sheet = LocalMedGemmaSetupReviewSheet(
            intent: intent, mayOpenOfficialPage: mayOpenOfficialPage, decision: decision,
        )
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
    private let intent: SetupIntent?
    private var literatureDecision: ((Bool) -> Void)?
    private let mayOpenOfficialPage: () -> Bool
    private let token = UITextField()
    private let validation = UILabel()

    init(intent: SetupIntent, mayOpenOfficialPage: @escaping () -> Bool,
         decision: @escaping (SetupDecision?) -> Void)
    {
        self.intent = intent
        self.mayOpenOfficialPage = mayOpenOfficialPage
        self.decision = decision
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .formSheet
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        init(literatureDecision: @escaping (Bool) -> Void) {
            intent = nil
            mayOpenOfficialPage = { false }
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
        guard let intent else {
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
        let title = adaptiveLabel(LocalMedGemmaReviewPresentation.title(isPreparing: intent == .prepare), style: .title2)
        title.accessibilityTraits.insert(.header)
        let body = adaptiveLabel(
            LocalMedGemmaReviewPresentation.explanation(isPreparing: intent == .prepare),
            style: .body,
        )
        let model = action(String(localized: "Open official model access"), selector: #selector(openModelAccess))
        let tokens = action(String(localized: "Open official token settings"), selector: #selector(openTokenSettings))
        token.isSecureTextEntry = true
        token.autocorrectionType = .no
        token.autocapitalizationType = .none
        token.textContentType = nil
        token.font = .preferredFont(forTextStyle: .body)
        token.adjustsFontForContentSizeCategory = true
        token.borderStyle = .roundedRect
        token.placeholder = String(localized: "Hugging Face read token")
        token.accessibilityLabel = String(localized: "Hugging Face read token")
        token.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        validation.font = .preferredFont(forTextStyle: .footnote)
        validation.adjustsFontForContentSizeCategory = true
        validation.numberOfLines = 0
        validation.textColor = .systemRed
        let cancel = action(String(localized: "Cancel"), selector: #selector(cancelReview))
        let next = action(LocalMedGemmaReviewPresentation.nextAction(isPreparing: intent == .prepare),
                          selector: #selector(continueReview))
        let rows: [UIView] = intent == .prepare
            ? [title, body, next, cancel] : [title, body, model, tokens, token, validation, next, cancel]
        LocalMedGemmaReviewPresentation.installRows(rows, in: view)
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
        if intent == nil {
            decideLiterature(true)
            closeIfOwned()
            return
        }
        if intent == .prepare {
            decide(.prepare, dismiss: true)
            return
        }
        guard let value = token.text, LocalMedGemmaPublisherTransfer.validTokenShape(value) else {
            validation.text = String(localized: "Enter a Hugging Face read token to continue.")
            clearAuthorizationInput()
            return
        }
        decide(.download(value), dismiss: true)
    }

    @objc private func openModelAccess() {
        openPublisherPage(LocalMedGemmaPublisherTransfer.repository)
    }

    @objc private func openTokenSettings() {
        // Official links do not transmit a token or automate any account or terms action.
        openPublisherPage(URL(string: "https://huggingface.co/settings/tokens")!)
    }

    private func openPublisherPage(_ url: URL) {
        guard intent == .download, decision != nil, mayOpenOfficialPage() else { return }
        decide(nil, dismiss: true)
        UIApplication.shared.open(url)
    }

    func invalidateAuthorization() {
        decision = nil
        literatureDecision = nil
        clearAuthorizationInput()
    }

    private func clearAuthorizationInput() {
        token.text = nil
    }

    private func decide(_ result: SetupDecision?, dismiss: Bool) {
        decideLiterature(false)
        let callback = decision
        decision = nil
        clearAuthorizationInput()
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
