import Combine
import Foundation

struct PlotTick: Decodable { let value: Double; let label: String }
struct PlotPoint: Decodable { let x: Double; let y: Double }
struct PlotMeasured: Decodable { let seriesId: String; let y: Double }
struct PlotRow: Decodable { let x: Double; let sourceX: String; let measured: [PlotMeasured] }
struct PlotSeries: Decodable { let id: String; let label: String; let color: String }
struct PlotLine: Decodable, Identifiable {
    let id: String; let seriesId: String; let bridge: Bool; let points: [PlotPoint]
    let color: String; let dash: [Double]; let opacity: Double
}

struct PlotBar {
    let x: Double; let sourceX: String; let seriesId: String
    let startX: Double; let endX: Double; let startY: Double; let endY: Double
    var identity: PlotBarIdentity {
        PlotBarIdentity(x: sourceX, seriesId: seriesId)
    }
}

struct PlotBarIdentity: Equatable {
    let x: String
    let seriesId: String
}

/// One native selection owner for rendered marks and drawing observation.
final class PlotSelectionAppearance: ObservableObject {
    @Published var highlightedLineX: Double?
    @Published var selected: PlotBarIdentity?

    func opacity(for bar: PlotBar, background: String) -> Double {
        // Existing transparent Overview plots did not blend selected colours.
        guard background != "transparent", let selected, selected != bar.identity else { return 1 }
        return 0.54
    }
}

/// Established Cartesian chart drawing dimensions, not layout constraints.
enum PlotAppearanceStyle {
    static let frameRadius: CGFloat = 8
    static let plotRadius: CGFloat = 6
    static let dotDiameter: CGFloat = 7
    static let activeDotDiameter: CGFloat = 10
    static let dotStroke: CGFloat = 2
    static let activeDotStroke: CGFloat = 2.5
    static let horizontalGridOpacity = 0.78
}

struct PlotModel: Decodable {
    let kind: String; let x: [Double]; let xTicks: [PlotTick]; let rows: [PlotRow]
    let lines: [PlotLine]; let series: [PlotSeries]; let yFormat: AppHealthChartAxisFormat
    let yDesiredCount: Int?; let fontSize: Double; let labelColor: String; let gridColor: String
    let background: String; let plotBackground: String; let pointFill: String; let yAxisSide: String

    var legend: [PlotSeries] {
        kind == "bar" ? series : []
    }

    var allZero: Bool {
        let measured = rows.flatMap(\.measured)
        return !measured.isEmpty && measured.allSatisfy { $0.y == 0 }
    }

    /// Equal data slots retain stable declared series positions even on sparse
    /// dates. One additional group share is whitespace; no pixel or fixture
    /// extents are needed. RectangleMark and ChartProxy use the same bounds.
    var bars: [PlotBar] {
        guard kind == "bar", !series.isEmpty else { return [] }
        let count = Double(series.count)
        let halfWidth = 1 / (2 * (count + 1))
        return rows.flatMap { row -> [PlotBar] in
            series.enumerated().compactMap { index, entry -> PlotBar? in
                guard let value = row.measured.first(where: { $0.seriesId == entry.id }) else { return nil }
                let center = row.x - 0.5 + (Double(index) + 0.5) / count
                return PlotBar(x: row.x, sourceX: row.sourceX, seriesId: entry.id,
                               startX: center - halfWidth, endX: center + halfWidth,
                               startY: 0, endY: value.y)
            }
        }
    }
}
