import SwiftUI
import UIKit

struct PlotMountedLabelReceipt: Equatable, Sendable {
    let generation: Int
    let key: String
    let text: String
    let size: CGSize
}

struct PlotMountedLabel: View {
    let generation: Int
    let key: String
    let text: String
    let fontSize: Double
    let color: Color
    let observed: (UUID, PlotMountedLabelReceipt?) -> Void
    @State private var owner = UUID()

    var body: some View {
        Text(text).font(.system(size: fontSize)).foregroundStyle(color)
            .background {
                GeometryReader { geometry in
                    Color.clear.accessibilityHidden(true)
                        .onAppear { observe(geometry.size) }
                        .onGeometryChange(for: PlotMountedLabelReceipt.self) { [generation, key, text] proxy in
                            PlotMountedLabelReceipt(generation: generation, key: key, text: text, size: proxy.size)
                        } action: { receipt in
                            publish(receipt)
                        }
                        .onDisappear { observed(owner, nil) }
                }
            }
    }

    private func observe(_ size: CGSize) {
        publish(PlotMountedLabelReceipt(generation: generation, key: key, text: text, size: size))
    }

    private func publish(_ receipt: PlotMountedLabelReceipt) {
        observed(owner, receipt.text.isEmpty || receipt.size.width <= 0 || receipt.size.height <= 0 ? nil : receipt)
    }
}

extension PlotModel {
    /// Drawing descriptors use the same mounted model as public Charts marks.
    /// No record identifiers or raw sources are included.
    func coldOverviewDrawing(labels: [String: String], size: CGSize, appearance: PlotSelectionAppearance) -> [String: [Any]] {
        var marks: [[String: Any]] = []
        let layout: [String: Any] = ["width": size.width, "height": size.height,
                                     "domain": x, "fontSize": fontSize,
                                     "background": background, "plotBackground": plotBackground,
                                     "gridColor": gridColor, "pointFill": pointFill,
                                     "barGridVisible": kind != "bar" || appearance.selected == nil,
                                     "frameRadius": PlotAppearanceStyle.frameRadius, "plotRadius": PlotAppearanceStyle.plotRadius,
                                     "gridOpacity": PlotAppearanceStyle.horizontalGridOpacity]
        for line in lines {
            let points = line.points.map { ["x": $0.x, "y": $0.y] }
            marks.append(["kind": "line", "points": points, "color": line.color,
                          "dash": line.dash, "opacity": line.opacity, "layout": layout])
            if !line.bridge {
                for point in points {
                    marks.append(["kind": "point", "point": point, "color": line.color,
                                  "fill": pointFill, "diameter": PlotAppearanceStyle.dotDiameter,
                                  "stroke": PlotAppearanceStyle.dotStroke, "layout": layout])
                }
            }
        }
        for bar in bars {
            let color = series.first { $0.id == bar.seriesId }?.color ?? ""
            marks.append(["kind": "bar", "startX": bar.startX, "endX": bar.endX,
                          "startY": bar.startY, "endY": bar.endY, "color": color,
                          "opacity": appearance.opacity(for: bar, background: plotBackground), "layout": layout])
        }
        if let selected = appearance.highlightedLineX {
            for line in lines {
                for point in line.points where point.x == selected {
                    marks.append(["kind": "activePoint", "point": ["x": point.x, "y": point.y],
                                  "color": line.color, "fill": pointFill, "diameter": PlotAppearanceStyle.activeDotDiameter,
                                  "stroke": PlotAppearanceStyle.activeDotStroke, "layout": layout])
                }
            }
        }
        let ordered = labels.keys.sorted()
        for key in ordered {
            if key.hasPrefix("legend:"),
               let series = legend.first(where: { key == "legend:\($0.id)" })
            {
                marks.append(["kind": "legendSymbol", "position": key, "color": series.color,
                              "fontSize": fontSize, "layout": layout])
            }
            marks.append(["kind": "label", "position": key, "color": labelColor,
                          "fontSize": fontSize, "layout": layout])
        }
        return ["labels": ordered.compactMap { labels[$0] } as [Any], "marks": marks as [Any]]
    }
}
