import UIKit

@MainActor
final class MedicalDocumentLocalFileController: UIViewController, UIScrollViewDelegate {
    private var pdf: CGPDFDocument?
    private var text: NSString?
    private let canvas = MedicalDocumentViewerPage(frame: .zero)
    private let scroll = UIScrollView()
    private let actionChrome = MedicalDocumentViewerActionChrome(frame: .zero)
    private var placement: MedicalDocumentViewerPlacement?
    private var page = 1
    private var previousOffsets: [Int] = []
    private var offset = 0
    private var nextOffset: Int?
    private var hasPrevious = false
    private var hasNext = false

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
        // The buttons float over the document; no bar takes room for them.
        navigationController?.setNavigationBarHidden(true, animated: false)
        canvas.accessibilityIdentifier = "medical-document-original-content"
        scroll.accessibilityIdentifier = "medical-document-original-viewport"
        // The placement states every inset; UIKit must not add the safe area again.
        scroll.contentInsetAdjustmentBehavior = .never
        actionChrome.activate = { [weak self] action in
            guard let self, !actionChrome.isOnRail || ownsActionChrome else { return }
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
        actionChrome.frame = view.bounds
        let next = actionChrome.reconcile(safe: view.safeAreaLayoutGuide.layoutFrame, admitsRail: ownsActionChrome)
        guard placement != next else { return }
        let old = placement
        placement = next
        let start = CGPoint(x: -next.insets.left, y: -next.insets.top)
        let atStart = old.map { scroll.contentOffset.y <= -$0.insets.top + 0.5 } ?? true
        scroll.frame = next.frame
        scroll.contentInset = next.insets
        scroll.verticalScrollIndicatorInsets = next.insets
        layoutPage()
        // The first line is clear of the buttons until the reader scrolls it under them.
        if atStart {
            scroll.contentOffset = start
        }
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
            hasPrevious = page > 1
            hasNext = page < pdf.numberOfPages
        } else if let text {
            nextOffset = nil
            hasNext = false
            hasPrevious = !previousOffsets.isEmpty
            canvas.text = (text, offset, { [weak self] consumed in
                guard let self, consumed > offset else { return }
                nextOffset = consumed < text.length ? consumed : nil
                hasNext = nextOffset != nil
                syncViewerActions()
            })
        }
        syncViewerActions()
        canvas.invalidatePage()
        layoutPage()
    }

    private func syncViewerActions() {
        actionChrome.setPageControls(.init(
            previous: hasPrevious, next: hasNext, counter: pdf.map { "\(page) / \($0.numberOfPages)" },
        ))
    }

    private func layoutPage() {
        guard let placement, placement.page.width > 0, placement.page.height > 0 else { return }
        let size = canvas.page.flatMap {
            MedicalDocumentFileRaster.fittedPage($0, maximum: placement.page.width)
        } ?? placement.page
        scroll.setZoomScale(1, animated: false)
        canvas.frame = CGRect(origin: .zero, size: size)
        scroll.contentSize = size
        if let title = placement.title {
            let counter = actionChrome.counter
            if counter.superview !== scroll {
                scroll.addSubview(counter)
            }
            // The document starts at the insets, so its title lies above it.
            counter.frame = title.offsetBy(dx: -placement.insets.left, dy: -placement.insets.top)
        }
        canvas.setNeedsDisplay()
    }
}
