import UIKit

enum LocalPreparationState: Sendable {
    case checking, unavailable, recheck, noReceipt, received, prepared, preparedRuntimeUnavailable
}

/// Paints the existing status and action views without owning their behavior.
@MainActor
final class LocalMedGemmaSettingsStatus: NSObject {
    private let status = UILabel()
    private let button = UIButton(type: .system)
    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        private let literatureReview = LocalMedGemmaLiteratureReview()
        private lazy var literatureButton = UIButton(type: .system)
        private var literatureSender: LocalMedGemmaLiteratureConsentSender?
    #endif

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
        private let ordinaryChoiceButton = UIButton(type: .system)
        private var ordinarySelection: LocalMedGemmaOrdinarySettingsSelection?
    #endif

    var actionSource: UIView {
        button
    }

    func install(
        in host: UIView, preparedUnavailable: @escaping () -> Void,
        configureAction: (UIButton) -> Void,
    ) {
        status.font = .preferredFont(forTextStyle: .subheadline)
        status.adjustsFontForContentSizeCategory = true
        status.numberOfLines = 0
        var configuration = UIButton.Configuration.tinted()
        configuration.title = String(localized: "Checking setup")
        button.configuration = configuration
        configureAction(button)
        let stack = UIStackView(arrangedSubviews: [status, button])
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                let title = String(localized: "Select MedGemma 2 for literature search")
                let selectedTitle = String(localized: "MedGemma 2 selected for literature search")
                let question = String(localized: "Use MedGemma 2 for literature search?")
                let explanation = String(localized: "This chooses the prepared on-device model for this feature in the current session. It does not change your default model or approve any search.")
            #else
                let title = String(localized: "Select MedGemma 2 for ordinary chat")
                let selectedTitle = String(localized: "MedGemma 2 selected for ordinary chat")
                let question = String(localized: "Use MedGemma 2 for ordinary chat?")
                let explanation = String(localized: "This chooses the prepared on-device model for ordinary text chat. It does not change the model used by other features.")
            #endif
            var ordinaryChoice = UIButton.Configuration.tinted()
            ordinaryChoice.title = title
            ordinaryChoiceButton.configuration = ordinaryChoice
            ordinaryChoiceButton.isHidden = true
            ordinaryChoiceButton.isEnabled = false
            stack.addArrangedSubview(ordinaryChoiceButton)
            ordinarySelection = LocalMedGemmaOrdinarySettingsSelection(
                host: host, ordinarySelectionButton: ordinaryChoiceButton,
                copy: .init(
                    title: question,
                    explanation: explanation,
                    cancel: String(localized: "Cancel"), confirm: String(localized: "Select model"),
                    actionTitle: title,
                    selectedTitle: selectedTitle,
                ),
                onPreparedUnavailable: preparedUnavailable,
                onPresentedSelection: { [weak self] selected in
                    guard let self, !ordinaryChoiceButton.isHidden else { return }
                    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                        literatureButton.isHidden = literatureSender == nil || !selected
                    #endif
                    status.text = selected
                        ? selectedTitle
                        : String(localized: "Model prepared on this device. Your selected model has not changed.")
                },
                onChoiceReadbackFailed: { [weak self] in
                    guard let self, !ordinaryChoiceButton.isHidden else { return }
                    status.text = String(localized: "The model is prepared, but its selection could not be saved. Try selecting it again.")
                },
            )
        #endif
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            var literature = UIButton.Configuration.tinted()
            literature.title = String(localized: "Allow literature searches")
            literatureButton.configuration = literature
            literatureButton.isHidden = true
            literatureButton.addTarget(self, action: #selector(reviewLiterature), for: .primaryActionTriggered)
            stack.addArrangedSubview(literatureButton)
        #endif
        stack.axis = .vertical
        stack.spacing = 6
        stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: host.topAnchor, constant: 4),
            stack.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: host.bottomAnchor),
        ])
    }

    func setLiteratureConsentSender(_ sender: LocalMedGemmaLiteratureConsentSender?) {
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            retireLiteratureReview()
            literatureSender = sender
            literatureButton.isHidden = sender == nil || ordinaryChoiceButton.isHidden || !ordinaryChoiceButton.isSelected
        #endif
    }

    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
        @objc private func reviewLiterature() {
            guard !literatureButton.isHidden, let sender = literatureSender,
                  let host = literatureButton.superview?.superview
            else { return }
            literatureReview.present(host: host, button: literatureButton) { receipt in
                guard let current = receipt.claim() else { receipt.finish(); return }
                sender(current) { DispatchQueue.main.async { receipt.finish() } }
            }
        }
    #endif

    func retireLiteratureReview() {
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            literatureReview.retire()
        #endif
    }

    func setStatus(_ text: String) {
        status.text = text
    }

    func setActionTitle(_ title: String) {
        button.configuration?.title = title
    }

    func display(_ state: LocalPreparationState) {
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
            let selectable: Bool = if case .prepared = state {
                LocalMedGemmaOrdinaryRuntime.explicitSelectionLinkageVerified
            } else {
                false
            }
            ordinaryChoiceButton.isHidden = !selectable
            ordinaryChoiceButton.isEnabled = selectable
            if !selectable {
                ordinarySelection?.retire()
                #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                    literatureButton.isHidden = true
                    retireLiteratureReview()
                #endif
            }
        #endif
        button.isEnabled = true
        switch state {
        case .checking:
            status.text = String(localized: "Checking on-device MedGemma 2 setup.")
            button.configuration?.title = String(localized: "Checking setup")
            button.isEnabled = false
        case .unavailable:
            status.text = String(localized: "Model storage could not be checked. Unlock this device and try again.")
            button.configuration?.title = String(localized: "Check setup status")
        case .recheck:
            status.text = String(localized: "Setup was interrupted. Check what was saved before trying again.")
            button.configuration?.title = String(localized: "Check setup status")
        case .noReceipt:
            if let reason = LocalMedGemmaDownloadAdmission.unavailableMessage {
                status.text = reason
                button.configuration?.title = String(localized: "Download unavailable")
                button.isEnabled = false
                return
            }
            status.text = String(localized: "MedGemma 2 · About 4.7 GB to download")
            button.configuration?.title = String(localized: "Review download")
        case .received:
            guard LocalMedGemmaDownloadAdmission.preparationAdmitted else {
                status.text = String(localized: "Downloaded on this device. Preparation is not available in this build.")
                button.configuration?.title = String(localized: "Preparation unavailable")
                button.isEnabled = false
                return
            }
            status.text = String(localized: "Downloaded on this device. Preparation does not select or start the model.")
            button.configuration?.title = String(localized: "Review preparation")
        case .preparedRuntimeUnavailable:
            status.text = [
                String(localized: "Model prepared on this device. Your selected model has not changed."),
                String(localized: "This build is missing the on-device runtime needed for MedGemma 2."),
            ].joined(separator: "\n")
            button.configuration?.title = String(localized: "Check setup status")
        case .prepared:
            status.text = String(localized: "Model prepared on this device. Your selected model has not changed.")
            button.configuration?.title = String(localized: "Prepared")
            button.isEnabled = false
            #if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
                ordinarySelection?.refreshSelection()
            #endif
        }
    }
}
