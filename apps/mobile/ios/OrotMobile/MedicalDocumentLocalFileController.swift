import UIKit

@MainActor
final class MedicalDocumentLocalFileController: UIViewController, UIScrollViewDelegate {
    private var pdf: CGPDFDocument?
    private var text: NSString?
    private let canvas = MedicalDocumentViewerPage(frame: .zero)
    private let scroll = UIScrollView()
    private let actionChrome = MedicalDocumentViewerActionChrome(frame: .zero)
    private var updatingActionChrome = false
    private var page = 1
    private var previousOffsets: [Int] = []
    private var offset = 0
    private var nextOffset: Int?
    private var previousButton: UIBarButtonItem?
    private var nextButton: UIBarButtonItem?

    private var firstAppearance: ((MedicalDocumentLocalFileController) -> Void)?
    var closed: (() -> Void)?

    init(firstAppearance: @escaping (MedicalDocumentLocalFileController) -> Void) {
        self.firstAppearance = firstAppearance
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        view.accessibilityViewIsModal = true
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .close, target: self, action: #selector(close),
        )
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = MedicalDocumentViewerActionChrome.Action.close.identifier
        canvas.accessibilityIdentifier = "medical-document-original-content"
        scroll.accessibilityIdentifier = "medical-document-original-viewport"
        navigationController?.navigationBar.accessibilityIdentifier = "medical-document-original-toolbar"
        actionChrome.activate = { [weak self] action in
            guard let self, ownsActionChrome else { return }
            switch action {
            case .close: close()
            case .previous: previousPage()
            case .next: nextPage()
            }
        }
        view.addSubview(actionChrome)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let arm = firstAppearance
        firstAppearance = nil
        arm?(self) // Still blank. Only the canvas's actual draw can publish.
        view.setNeedsLayout()
    }

    func arm(
        _ value: MedicalDocumentViewerOriginal,
        canPrepare: @escaping () -> Bool, admitPaint: @escaping () -> Bool, keepPaint: @escaping () -> Bool,
    ) -> Bool {
        switch value.content {
        case let .pdf(bytes):
            guard let opened = MedicalDocumentFileRaster.pdf(bytes) else { return false }
            pdf = opened
        case let .text(body):
            text = body as NSString
        }
        canvas.canPrepare = canPrepare
        canvas.admitPaint = admitPaint
        canvas.keepPaint = keepPaint
        previousButton = pageButton("chevron.left", label: "이전 페이지", action: #selector(previousPage))
        nextButton = pageButton("chevron.right", label: "다음 페이지", action: #selector(nextPage))
        previousButton?.accessibilityIdentifier = MedicalDocumentViewerActionChrome.Action.previous.identifier
        nextButton?.accessibilityIdentifier = MedicalDocumentViewerActionChrome.Action.next.identifier
        navigationItem.leftBarButtonItems = [previousButton, nextButton].compactMap(\.self)
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = pdf == nil ? 1 : 4
        scroll.delegate = self
        scroll.addSubview(canvas)
        view.insertSubview(scroll, belowSubview: actionChrome)
        updatePage()
        view.setNeedsLayout()
        return true
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // UIKit may reenter layout while changing its navigation bar.
        guard !updatingActionChrome else { return }
        updatingActionChrome = true
        let frame = viewerFrame()
        updatingActionChrome = false
        guard scroll.frame != frame else { return }
        scroll.frame = frame
        layoutPage()
    }

    private func viewerFrame() -> CGRect {
        actionChrome.frame = view.bounds
        if ownsActionChrome, let navigationController {
            _ = actionChrome.reconcile(safe: view.safeAreaLayoutGuide.layoutFrame)
            if let receipt = actionChrome.receipt {
                // The fallback is removed only after a live target has been laid out.
                if !navigationController.isNavigationBarHidden {
                    navigationController.setNavigationBarHidden(true, animated: false)
                }
                actionChrome.frame = view.bounds
                let frame = actionChrome.reconcile(safe: view.safeAreaLayoutGuide.layoutFrame)
                if actionChrome.receipt == receipt {
                    return frame
                }
                // A failed post-transition proof must not leave an unreachable close or oscillate.
                actionChrome.reject(receipt)
            }
        }
        actionChrome.retirePresentation()
        if let navigationController, navigationController.isNavigationBarHidden {
            navigationController.setNavigationBarHidden(false, animated: false)
        }
        return view.bounds.inset(by: view.safeAreaInsets)
    }

    private var ownsActionChrome: Bool {
        guard let owner = navigationController, let window = viewIfLoaded?.window,
              owner.viewIfLoaded?.window === window, owner.topViewController === self, !view.isHidden,
              let presenter = owner.presentingViewController, presenter.viewIfLoaded?.window === window,
              presenter.presentedViewController === owner, owner.presentedViewController == nil,
              !owner.isBeingDismissed, !owner.isBeingPresented else { return false }
        return true
    }

    override func accessibilityPerformEscape() -> Bool {
        guard ownsActionChrome else { return false }
        close()
        return true
    }

    func viewForZooming(in _: UIScrollView) -> UIView? {
        canvas
    }

    func redrawOnReturn() {
        canvas.setNeedsDisplay()
    }

    func withdraw() {
        firstAppearance = nil
        closed = nil
        canvas.withdraw()
        actionChrome.withdraw()
        text = nil
        pdf = nil
        view.isHidden = true
    }

    @objc private func close() {
        if let closed {
            closed()
        } else {
            withdraw()
            dismiss(animated: false)
        }
    }

    @objc private func previousPage() {
        guard canvas.canPrepare?() == true else { return }
        if pdf != nil {
            guard page > 1 else { return }
            page -= 1
        } else {
            guard let last = previousOffsets.popLast() else { return }
            offset = last
        }
        updatePage()
    }

    @objc private func nextPage() {
        guard canvas.canPrepare?() == true else { return }
        if let pdf {
            guard page < pdf.numberOfPages else { return }
            page += 1
        } else {
            guard let nextOffset else { return }
            previousOffsets.append(offset)
            offset = nextOffset
        }
        updatePage()
    }

    private func updatePage() {
        if let pdf {
            canvas.page = pdf.page(at: page)
            canvas.pageLabel = "페이지 \(page) / \(pdf.numberOfPages)"
            previousButton?.isEnabled = page > 1
            nextButton?.isEnabled = page < pdf.numberOfPages
            navigationItem.title = "\(page) / \(pdf.numberOfPages)"
        } else if let text {
            nextOffset = nil
            nextButton?.isEnabled = false
            previousButton?.isEnabled = !previousOffsets.isEmpty
            canvas.text = (text, offset, { [weak self] consumed in
                guard let self, consumed > offset else { return }
                nextOffset = consumed < text.length ? consumed : nil
                nextButton?.isEnabled = nextOffset != nil
                syncViewerActions()
            })
        }
        syncViewerActions()
        canvas.invalidatePage()
        layoutPage()
    }

    private func syncViewerActions() {
        actionChrome.setPageControls(.init(
            previous: previousButton?.isEnabled == true,
            next: nextButton?.isEnabled == true,
            counter: navigationItem.title,
        ))
    }

    private func layoutPage() {
        guard scroll.bounds.width > 0, scroll.bounds.height > 0 else { return }
        let size = canvas.page.flatMap {
            MedicalDocumentFileRaster.fittedPage($0, maximum: scroll.bounds.width)
        } ?? scroll.bounds.size
        scroll.setZoomScale(1, animated: false)
        canvas.frame = CGRect(origin: .zero, size: size)
        scroll.contentSize = size
        canvas.setNeedsDisplay()
    }

    private func pageButton(_ image: String, label: String, action: Selector) -> UIBarButtonItem {
        let button = UIBarButtonItem(image: UIImage(systemName: image), style: .plain, target: self, action: action)
        button.accessibilityLabel = label
        return button
    }
}
