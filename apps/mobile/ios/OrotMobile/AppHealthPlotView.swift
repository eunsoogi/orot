import React
import SwiftUI
import UIKit

/// Private prototype: the bridge owns the hosted view and retires it when detached.
@objc(AppHealthPlotView)
final class AppHealthPlotView: UIView, OrotColdOverviewDrawingSource {
    @objc var plotJSON: NSString? {
        didSet {
            if plotJSON != oldValue {
                updatePlot()
            }
        }
    }

    @objc var selectionEnabled = false {
        didSet {
            if selectionEnabled != oldValue {
                updatePlot()
            }
        }
    }

    @objc var onPlotSelection: RCTDirectEventBlock?
    private var host: UIHostingController<AppHealthPlotContent>?
    private weak var hostParent: UIViewController?
    private var generation = 0
    private var observedLabels: [UUID: PlotMountedLabelReceipt] = [:]
    private let appearance = PlotSelectionAppearance()

    /// Current mounted chart drawing state, not a screen capture. Labels have
    /// come from the native chart's own layout callbacks.
    func coldOverviewDrawingSnapshot() -> [String: [Any]] {
        guard let model = host?.rootView.model else { return ["labels": [], "marks": []] }
        let labels = Dictionary(observedLabels.values.map { ($0.key, $0.text) }, uniquingKeysWith: { first, _ in first })
        return model.coldOverviewDrawing(labels: labels, size: bounds.size, appearance: appearance)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow(); updatePlot()
    }

    private func parentController() -> UIViewController? {
        var candidate: UIResponder? = self
        while let current = candidate {
            if let controller = current as? UIViewController {
                return controller
            }
            candidate = current.next
        }
        return nil
    }

    private func retire() {
        host?.willMove(toParent: nil)
        host?.view.removeFromSuperview()
        host?.removeFromParent()
        host = nil; hostParent = nil
        observedLabels = [:]
        appearance.selected = nil
        appearance.highlightedLineX = nil
    }

    private func updatePlot() {
        generation += 1
        let epoch = generation
        observedLabels = [:]
        isUserInteractionEnabled = selectionEnabled
        guard window != nil, let parent = parentController(), let json = plotJSON as String?,
              let bytes = json.data(using: .utf8), let model = try? JSONDecoder().decode(PlotModel.self, from: bytes),
              model.x.count == 2,
              model.x[0] < model.x[1] ||
              (model.kind == "line" && model.rows.count == 1 && model.rows[0].x == model.x[0] &&
                  model.x[0] == model.x[1]),
              [model.labelColor, model.gridColor, model.background, model.plotBackground, model.pointFill].allSatisfy({ plotColor($0) != nil }),
              model.lines.allSatisfy({ plotColor($0.color) != nil }),
              model.legend.allSatisfy({ plotColor($0.color) != nil })
        else { retire(); return }
        // The mounted React chart retains an actual selected mark through
        // appearance updates; its existing data/size remount ends selection.
        if let selected = appearance.selected, !model.bars.contains(where: { $0.identity == selected }) {
            appearance.selected = nil
        }
        if let selected = appearance.highlightedLineX,
           model.kind != "line" || !model.rows.contains(where: { $0.x == selected && !$0.measured.isEmpty })
        {
            appearance.highlightedLineX = nil
        }
        let content = AppHealthPlotContent(model: model, selectionEnabled: selectionEnabled, selection: { [weak self] value in
            guard let self, generation == epoch, window != nil, selectionEnabled else { return }
            // The existing JS tooltip owns repeated selection and explicit deselection.
            if let value {
                onPlotSelection?(["selection": value])
            } else {
                onPlotSelection?(["selection": NSNull()])
            }
        }, labelObserved: { [weak self] owner, receipt in
            guard let self, generation == epoch, window != nil else { return }
            if let receipt, receipt.generation != epoch {
                return
            }
            observedLabels[owner] = receipt
        }, appearance: appearance, generation: epoch)
        isAccessibilityElement = false; accessibilityElementsHidden = true
        if let host, hostParent === parent {
            host.rootView = content; return
        }
        retire()
        let next = UIHostingController(rootView: content)
        parent.addChild(next)
        next.view.backgroundColor = .clear
        next.view.frame = bounds
        next.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        next.view.isAccessibilityElement = false
        next.view.accessibilityElementsHidden = true
        addSubview(next.view)
        next.didMove(toParent: parent)
        host = next; hostParent = parent
    }
}
