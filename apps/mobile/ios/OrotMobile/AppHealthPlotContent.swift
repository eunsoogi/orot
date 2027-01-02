import Charts
import SwiftUI
import UIKit

func plotColor(_ value: String) -> Color? {
    if value == "transparent" {
        return .clear
    }
    guard value.hasPrefix("#"), value.count == 7 || value.count == 9,
          let rgb = UInt64(value.dropFirst(), radix: 16) else { return nil }
    let alpha = value.count == 9
    let hex = alpha ? rgb >> 8 : rgb
    return Color(red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255,
                 blue: Double(hex & 255) / 255, opacity: alpha ? Double(rgb & 255) / 255 : 1)
}

struct AppHealthPlotContent: View {
    let model: PlotModel
    let selectionEnabled: Bool
    let selection: ([String: Any]?) -> Void
    let labelObserved: (UUID, PlotMountedLabelReceipt?) -> Void
    @ObservedObject var appearance: PlotSelectionAppearance
    var generation = 0

    var body: some View {
        Chart {
            ForEach(model.lines) { line in
                ForEach(Array(line.points.enumerated()), id: \.offset) { _, point in
                    if let category = model.singletonCategory {
                        lineMarks(line, point, x: category)
                    } else {
                        lineMarks(line, point, x: point.x)
                    }
                }
            }
            ForEach(Array(model.bars.enumerated()), id: \.offset) { _, bar in
                // App-owned stable data slots; Swift Charts owns rectangle rendering.
                RectangleMark(xStart: .value("Start", bar.startX), xEnd: .value("End", bar.endX),
                              yStart: .value("Base", bar.startY), yEnd: .value("Value", bar.endY))
                    .foregroundStyle(by: .value("Series", bar.seriesId))
                    .opacity(appearance.opacity(for: bar, background: model.plotBackground))
                    .cornerRadius(bar.endY == 0 ? 0 : 5, style: .circular)
            }
            // The previous chart drew active dots for each selected defined
            // segment in a separate overlay above the ordinary marks.
            if let selected = appearance.highlightedLineX {
                ForEach(model.lines) { line in
                    ForEach(Array(line.points.filter { $0.x == selected }.enumerated()), id: \.offset) { _, point in
                        if let category = model.singletonCategory {
                            dotMark(line, point, x: category, active: true)
                        } else {
                            dotMark(line, point, x: point.x, active: true)
                        }
                    }
                }
            }
        }
        .healthPlotXScale(model.x, category: model.singletonCategory)
        .healthPlotYScale(allZero: model.allZero)
        .chartForegroundStyleScale(domain: model.legend.map(\.id), range: model.legend.map { plotColor($0.color)! })
        .chartLegend(position: .bottom, alignment: .center) {
            if model.legend.count > 1 {
                HStack {
                    ForEach(model.legend, id: \.id) { item in
                        Label {
                            mountedLabel(item.label, key: "legend:\(item.id)")
                        } icon: {
                            Image(systemName: "square.fill").foregroundStyle(plotColor(item.color)!)
                        }
                        .font(.system(size: model.fontSize))
                    }
                }
            }
        }
        .chartLegend(model.legend.count > 1 ? .visible : .hidden)
        .chartXAxis {
            if let category = model.singletonCategory, let tick = model.xTicks.first {
                AxisMarks(values: [category]) { _ in
                    AxisValueLabel { axisLabel(tick.label, value: tick.value, axis: "x") }
                }
            } else {
                AxisMarks(values: model.xTicks.map(\.value)) { value in
                    if let tick = model.xTicks.first(where: { $0.value == value.as(Double.self) }) {
                        AxisValueLabel { axisLabel(tick.label, value: tick.value, axis: "x") }
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(position: model.yAxisSide == "leading" ? .leading : .trailing, values: .automatic(desiredCount: model.yDesiredCount)) { value in
                if model.kind != "bar" || appearance.selected == nil {
                    AxisGridLine(stroke: StrokeStyle(lineWidth: 1))
                        .foregroundStyle(plotColor(model.gridColor)!.opacity(PlotAppearanceStyle.horizontalGridOpacity))
                }
                if let number = value.as(Double.self), let label = model.yFormat.label(for: number) {
                    AxisValueLabel { axisLabel(label, value: number, axis: "y") }
                }
            }
        }
        .chartOverlay { proxy in
            GeometryReader { reader in
                if selectionEnabled, let frame = proxy.plotFrame {
                    Color.clear.contentShape(Rectangle()).gesture(SpatialTapGesture().onEnded { tap in
                        select(at: tap.location, proxy: proxy, plot: reader[frame])
                    })
                }
            }
        }
        .chartPlotStyle {
            $0.background {
                RoundedRectangle(cornerRadius: PlotAppearanceStyle.plotRadius, style: .circular)
                    .fill(plotColor(model.plotBackground)!)
            }.padding()
        }
        .background {
            RoundedRectangle(cornerRadius: PlotAppearanceStyle.frameRadius, style: .circular)
                .fill(plotColor(model.background)!)
        }
        .accessibilityHidden(true)
    }

    /// A mounted label owns its own measured receipt; this does not infer
    /// final visible clipping or label collisions within Swift Charts.
    private func mountedLabel(_ text: String, key: String) -> some View {
        PlotMountedLabel(generation: generation, key: key, text: text, fontSize: model.fontSize,
                         color: plotColor(model.labelColor)!, observed: labelObserved)
    }

    private func axisLabel(_ label: String, value: Double, axis: String) -> some View {
        mountedLabel(label, key: "\(axis):\(value)")
    }

    @ChartContentBuilder private func lineMarks(_ line: PlotLine, _ point: PlotPoint, x: some Plottable) -> some ChartContent {
        LineMark(x: .value("Position", x), y: .value("Value", point.y), series: .value("Segment", line.id))
            .interpolationMethod(.linear)
            .foregroundStyle(plotColor(line.color)!.opacity(line.opacity))
            .lineStyle(StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round, dash: line.dash.map { CGFloat($0) }))
        if !line.bridge {
            dotMark(line, point, x: x, active: false)
        }
    }

    private func dotMark(_ line: PlotLine, _ point: PlotPoint, x: some Plottable, active: Bool) -> some ChartContent {
        let diameter = active ? PlotAppearanceStyle.activeDotDiameter : PlotAppearanceStyle.dotDiameter
        let stroke = active ? PlotAppearanceStyle.activeDotStroke : PlotAppearanceStyle.dotStroke
        return PointMark(x: .value("Position", x), y: .value("Value", point.y))
            .symbol {
                Circle().fill(plotColor(model.pointFill)!)
                    .overlay(Circle().stroke(plotColor(line.color)!, lineWidth: stroke))
                    .frame(width: diameter, height: diameter).opacity(active ? 1 : line.opacity)
            }
    }

    private func select(at point: CGPoint, proxy: ChartProxy, plot: CGRect) {
        if model.kind == "line" {
            selectLine(at: point, proxy: proxy, plot: plot)
        } else {
            selectBar(at: point, proxy: proxy, plot: plot)
        }
    }

    private func selectLine(at point: CGPoint, proxy: ChartProxy, plot: CGRect) {
        // Keep the existing screen-point interaction allowance, independent of the domain.
        guard (plot.minX - 16 ... plot.maxX + 16).contains(point.x) else {
            appearance.highlightedLineX = nil
            selection(nil)
            return
        }
        let positions = model.rows.compactMap { row in
            model.positionX(row.x, proxy: proxy).map { (row: row, x: plot.minX + $0) }
        }
        guard let nearest = positions.min(by: { abs($0.x - point.x) < abs($1.x - point.x) }),
              let first = nearest.row.measured.first
        else {
            // A true empty row (including a bridge-only gap) does not emit a callback.
            return
        }
        let ys = nearest.row.measured.compactMap { proxy.position(forY: $0.y) }
        // The original source identity is independent of the tooltip's topmost measured mark.
        guard ys.count == nearest.row.measured.count, let top = ys.min() else { return }
        appearance.highlightedLineX = nearest.row.x
        emit(sourceX: nearest.row.sourceX, seriesId: first.seriesId, x: nearest.x, y: plot.minY + top)
    }

    private func selectBar(at point: CGPoint, proxy: ChartProxy, plot: CGRect) {
        // ChartProxy maps the same rectangle extents used by RectangleMark to real native points.
        let hits = model.bars.compactMap { bar -> (bar: PlotBar, center: CGPoint, top: CGFloat)? in
            guard let x1 = proxy.position(forX: bar.startX), let x2 = proxy.position(forX: bar.endX),
                  let y1 = proxy.position(forY: bar.startY), let y2 = proxy.position(forY: bar.endY) else { return nil }
            let left = plot.minX + min(x1, x2), right = plot.minX + max(x1, x2)
            let top = plot.minY + min(y1, y2), bottom = plot.minY + max(y1, y2)
            // Inclusive bounds intentionally keep a real zero-height bar selectable.
            guard (left - 6 ... right + 6).contains(point.x),
                  (top - 6 ... bottom + 6).contains(point.y) else { return nil }
            return (bar, CGPoint(x: (left + right) / 2, y: (top + bottom) / 2), top)
        }
        func distance(_ center: CGPoint) -> CGFloat {
            abs(center.x - point.x) + abs(center.y - point.y)
        }
        // Stable iteration order retains the first mark when actual centers are equally near.
        guard let hit = hits.min(by: { distance($0.center) < distance($1.center) }) else {
            appearance.selected = nil
            selection(nil)
            return
        }
        appearance.selected = hit.bar.identity
        emit(sourceX: hit.bar.sourceX, seriesId: hit.bar.seriesId, x: hit.center.x, y: hit.top)
    }

    private func emit(sourceX: String, seriesId: String, x: CGFloat, y: CGFloat) {
        selection(["x": sourceX, "seriesId": seriesId, "position": ["x": x, "y": y]])
    }
}

private extension PlotModel {
    var singletonCategory: String? {
        kind == "line" && x[0] == x[1] ? rows.first?.sourceX : nil
    }

    func positionX(_ x: Double, proxy: ChartProxy) -> CGFloat? {
        if let category = singletonCategory {
            return proxy.position(forX: category)
        }
        return proxy.position(forX: x)
    }
}

private extension View {
    @ViewBuilder func healthPlotXScale(_ domain: [Double], category: String?) -> some View {
        // A single measured row is categorical: Charts centers it without inventing a time range.
        if let category {
            chartXScale(domain: [category])
        } else {
            chartXScale(domain: domain[0] ... domain[1])
        }
    }

    @ViewBuilder func healthPlotYScale(allZero: Bool) -> some View {
        // A measured all-zero plot retains the established symmetric domain.
        if allZero {
            chartYScale(domain: -1.0 ... 1.0)
        } else {
            chartYScale(domain: .automatic(includesZero: true))
        }
    }
}
