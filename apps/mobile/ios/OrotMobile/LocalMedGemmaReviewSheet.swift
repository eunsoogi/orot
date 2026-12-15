import SafariServices
import UIKit

enum SetupIntent: Equatable {
    case download, prepare
}

enum SetupDecision: Equatable {
    case download, prepare
}

/// Only the creating control receives the teardown handles for this sheet.
@MainActor
struct LocalMedGemmaReviewSheetHandle {
    let controller: UIViewController
    let closeIfOwned: () -> Void
    let invalidateAuthorization: () -> Void

    static func makeSetup(intent: SetupIntent, decision: @escaping (SetupDecision?) -> Void) -> Self {
        let sheet = LocalMedGemmaSetupReviewSheet(intent: intent, decision: decision)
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
    init(intent: SetupIntent, decision: @escaping (SetupDecision?) -> Void) {
        self.intent = intent
        self.decision = decision
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .formSheet
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        init(literatureDecision: @escaping (Bool) -> Void) {
            intent = nil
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
        if intent == .download {
            installDownloadReview(); return
        }
        guard intent != nil else {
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
        // The links open read-only pages over this review, not the sign-in.
        if !(presentedViewController is SFSafariViewController) {
            decide(nil, dismiss: false)
        }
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
        if intent == .download {
            decide(.download, dismiss: false); return
        }
        if intent == nil {
            decideLiterature(true)
            closeIfOwned()
            return
        }
        decide(.prepare, dismiss: true)
    }

    private func installDownloadReview() {
        let copy = LocalMedGemmaReviewPresentation.self
        let title = adaptiveLabel(copy.downloadTitle, style: .title2)
        title.accessibilityTraits.insert(.header)
        let body = adaptiveLabel(copy.downloadExplanation, style: .body)
        let terms = action(copy.downloadTerms, selector: #selector(openTerms))
        let prohibited = action(copy.downloadProhibited, selector: #selector(openProhibitedUse))
        let publisher = action(copy.publisherModelPage, selector: #selector(openPublisherModelPage))
        [terms, prohibited, publisher].forEach { $0.accessibilityTraits.insert(.link) }
        let next = action(copy.downloadContinue, selector: #selector(continueReview))
        let cancel = action(String(localized: "Cancel"), selector: #selector(cancelReview))
        LocalMedGemmaReviewPresentation.installRows([title, body, terms, prohibited, publisher, next, cancel], in: view)
    }

    @objc private func openTerms() {
        openPolicy("terms")
    }

    @objc private func openProhibitedUse() {
        openPolicy("prohibited-use-policy")
    }

    @objc private func openPublisherModelPage() {
        guard intent == .download, decision != nil, presentedViewController == nil,
              let url = URL(string: "https://huggingface.co/litert-community/medgemma-2-e4b-it-litert-lm")
        else { return }
        // Publisher consent happens only on the website. Returning requires a fresh explicit review.
        decide(nil, dismiss: true)
        UIApplication.shared.open(url)
    }

    private func openPolicy(_ path: String) {
        guard presentedViewController == nil,
              let url = URL(string: "https://developers.google.com/health-ai-developer-foundations/" + path)
        else { return }
        let browser = SFSafariViewController(url: url)
        browser.modalPresentationStyle = .pageSheet
        present(browser, animated: true)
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
