import React
import UIKit

/// Presents the shared date-only sheet from the window containing the React control.
/// Every date input in the app uses this one anchor; callers differ only in their request.
final class DateSelectionSheetAnchor: UIView {
    @objc var onResult: RCTDirectEventBlock? {
        didSet { applyRequest() }
    }

    @objc var request: NSDictionary = [:] {
        didSet { applyRequest() }
    }

    private var lastRequest = 0
    private var sheet: (requestID: Int, controller: DateSelectionSheetController)?
    private var retiring = false

    override func didMoveToWindow() {
        super.didMoveToWindow()
        applyRequest()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        applyRequest()
    }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        // A presenting ancestor may temporarily leave the window; removing
        // this anchor itself, unlike geometry churn, ends its ownership.
        guard superview == nil, let owner = sheet?.controller else { return }
        // React may remove and reattach this same view inside one mount batch.
        DispatchQueue.main.async { [weak self, weak owner] in
            guard let owner else { return }
            if let self {
                if superview == nil, sheet?.controller === owner {
                    retireSheet()
                }
            } else {
                owner.retire()
                if owner.presentingViewController?.presentedViewController === owner {
                    owner.dismiss(animated: false)
                }
            }
        }
    }

    private func applyRequest() {
        // React can deliver it before mounting or layout. A positive request
        // is not consumed until its original view can actually present.
        guard let identifier = request["id"] as? Int, identifier > 0, !retiring else { return }
        let rail = DateSelectionSheetRail(request["rail"] as? NSDictionary)
        if let sheet {
            if sheet.requestID == identifier {
                sheet.controller.updateRail(rail)
            } else if identifier > sheet.requestID {
                retireSheet()
            }
            return
        }
        guard identifier > lastRequest, window != nil, !bounds.isEmpty, onResult != nil else { return }
        lastRequest = identifier
        presentSheet(request, identifier: identifier, rail: rail)
    }

    private func retireSheet() {
        guard let owner = sheet?.controller else { return }
        sheet = nil
        owner.retire()
        retiring = true
        dismissRetiredSheet(owner)
    }

    private func dismissRetiredSheet(_ owner: DateSelectionSheetController) {
        if owner.isBeingPresented || owner.isBeingDismissed, let coordinator = owner.transitionCoordinator,
           coordinator.animate(alongsideTransition: nil, completion: { [weak self, weak owner] _ in
               if let owner {
                   self?.dismissRetiredSheet(owner)
               } else {
                   self?.endRetirement()
               }
           })
        {
            return
        }
        if owner.presentingViewController?.presentedViewController === owner {
            owner.dismiss(animated: false) { [weak self] in self?.endRetirement() }
        } else {
            endRetirement()
        }
    }

    private func endRetirement() {
        retiring = false
        applyRequest()
    }

    private func emit(_ identifier: Int, _ fields: [String: Any] = [:]) {
        var event = fields
        event["id"] = identifier
        onResult?(event)
    }

    private func presentSheet(_ request: NSDictionary, identifier: Int, rail: DateSelectionSheetRail?) {
        let value = request["date"] as? String ?? ""
        guard sheet == nil, let anchor = WindowPresentationAnchor.resolve(from: self),
              let copy = DateSelectionSheetCopy(request["copy"] as? NSDictionary),
              let bounds = DateSelectionSheetDate.bounds(
                  minimum: request["minimum"] as? String, maximum: request["maximum"] as? String,
              )
        else {
            emit(identifier, ["error": "unavailable"])
            return
        }
        let original = CivilDay(string: value)
        let initial = DateSelectionSheetDate.initial(
            value: value, suggested: request["initial"] as? String, today: DateSelectionSheetDate.today(), bounds: bounds,
        )
        let preservesOriginal = !value.isEmpty && original == nil
        anchor.window.endEditing(true)
        let controller = DateSelectionSheetController(
            initial: initial, bounds: bounds, hasOriginal: !value.isEmpty, showsOriginalNotice: preservesOriginal,
            locale: DateSelectionSheetLocale.locale(request["locale"] as? String), copy: copy, rail: rail,
            fullWindow: DateSelectionSheetActionHost.canPresentOnPhysicalRail(rail, in: anchor.window),
        ) { [weak self] date in
            guard let self, sheet?.requestID == identifier else { return }
            sheet = nil
            emit(identifier, date.map { ["date": $0] } ?? [:])
        }
        sheet = (identifier, controller)
        anchor.present(controller) { [weak self, weak controller] presented in
            guard !presented, let self, sheet?.requestID == identifier else { return }
            controller?.dismiss(animated: false)
            sheet = nil
            emit(identifier, ["error": "unavailable"])
        }
    }
}

@objc(DateSelectionSheetAnchorManager)
final class DateSelectionSheetAnchorManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        DateSelectionSheetAnchor()
    }
}
