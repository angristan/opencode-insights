const ui = require("@opencode/ui")
const { placeholder } = require("./dashboard.js")
const { tokenTotal } = require("./stats.js")

const muted = { size: 11, lineHeight: 14, color: "text-muted", tabular: true, noWrap: true }
const choices = [
  { id: "responses", label: "Responses" },
  { id: "tokens", label: "Tokens" },
  { id: "cost", label: "Cost" },
]
const explanations = {
  responses: "One prompt can lead to several model responses, including subagent responses.",
  tokens: "Includes input, output, reasoning, cache reads and cache writes.",
  cost: "OpenCode’s reported cost in USD. Subscription usage may appear as zero.",
}

// Four equal intervals. Round up to a readable increment, with whole counts
// for responses and tokens and fractional dollars for very small costs.
function axis(peak, dollars) {
  const minimum = dollars ? (peak ? 0.000001 : 0.01) : 1
  const raw = Math.max(minimum, peak / 4)
  const unit = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map(n => unit * n)
    .find(n => n >= raw && (dollars || Number.isInteger(n)))
  return [4, 3, 2, 1, 0].map(n => n * step)
}

module.exports = function chart(data, daily, width, state, changed, format, motion, tones, map) {
  const mode = state.mode
  const money = mode === "cost"
  const days = data?.daily
  const values = mode === "responses" ? days?.map(day => day.steps) : daily.values?.map(day => day[mode])
  const index = values ? state.day : null
  const selected = index != null && days[index]
  const total = !data ? null : money ? data.cost : mode === "tokens" ? tokenTotal(data.tokens) : data.steps
  const value = selected ? values[index] : total
  const readout = value == null ? null : selected && money && value > 0 && value < 0.01
    ? format.tickCost(value) + " USD" : format[mode](value)
  const picker = ui.tabs({
    key: "measure", items: choices, value: mode, variant: "underline", size: "small",
    onChange({ value }) {
      if (!choices.some(item => item.id === value) || mode === value) return
      state.mode = value
      state.hover = state.model = null
      state.day = null
      changed.Fire()
    },
  })
  const title = selected ? selected.date : state.days + " days"
  const heading = ui.row({ key: "readout", align: "center", justify: "between", gap: 6,
    help: explanations[mode] + " Time zone: " + state.period.zone }, [
    ui.text(title, muted),
    readout ? ui.text(readout, { size: 12, weight: "medium", lineHeight: 16, color: "text-chrome",
      opacity: state.summaryOpacity, tabular: true, noWrap: true }) : placeholder(78),
  ])
  const height = 86
  const head = ui.row({ w: "full", align: "center", justify: width >= 300 ? "between" : "center" }, [
    width >= 300 ? ui.text(map ? "Model mix" : "Activity", { ...muted, size: 12 }) : null,
    picker,
  ])
  const dailyHeader = ui.row({ w: "full", align: "center", justify: "between", h: 20 }, [
    width >= 305 ? ui.text("Daily " + (money ? "cost" : mode), { ...muted, size: 12 }) : null, heading,
  ])
  function panel(children) {
    return ui.col({ key: "chart", gap: 5, w: "full" }, [
      head, map, map ? ui.box({ h: 4 }) : null, dailyHeader,
      ui.col({ w: "full", gap: 3, px: 9, pt: 6, pb: 5, radius: 6, fill: "surface-1", border: "border-weak", borderWidth: 0.5 }, children),
    ])
  }
  function dates(axisWidth, peak) {
    const peakLabel = peak == null ? placeholder(56)
      : ui.text("Peak " + (money ? format.tickCost(peak) : format.compact(peak)), muted)
    return ui.row({ w: "full", pl: axisWidth + 8, h: 14, align: "center", justify: "between" }, [
      ui.text(state.period.days[0], muted),
      width >= 315 ? peakLabel : null,
      ui.text("Today", muted),
    ])
  }
  if (!values) {
    if (data && daily.status === "error") return panel([
      ui.col({ h: height + 17, w: "full", align: "center", justify: "center" }, [
        ui.text("Daily totals unavailable. Try refreshing.", { ...muted, noWrap: false, wrap: true }),
      ]),
    ])
    // Keep the plot and date row in place without drawing invented values.
    return panel([
      ui.col({ key: "pending", role: "status", label: data ? "Loading daily totals" : "Loading usage",
        w: "full", h: height, justify: "between" }, [24, 21, 24, 18, 8].map(w =>
        ui.row({ w: "full", h: 14, gap: 8, align: "center" }, [
          ui.row({ w: 28, justify: "end" }, [placeholder(w, 6)]),
          ui.box({ grow: 1, h: 1, fill: "border-weak" }),
        ]))),
      dates(28),
    ])
  }
  const peak = Math.max(...values)
  const ticks = axis(peak, money)
  const axisLabels = ticks.map(n => money ? format.tickCost(n) : format.compact(n))
  const axisWidth = Math.max(...axisLabels.map(text => text.length)) * 7 + 4
  const w = Math.max(1, width - axisWidth - 26)
  const step = w / days.length
  const bar = Math.min(42, step * (days.length > 7 ? 0.82 : 0.72))
  const ink = tones[money ? 2 : mode === "tokens" ? 1 : 0].ink
  const shapes = ticks.map((_, i) => ({
    kind: "line", from: [0, 7 + i * 18], to: [w, 7 + i * 18], color: "border-weak",
    dash: i < 4 ? [1, 4] : undefined, width: 1,
  }))
  values.forEach((v, i) => {
    const h = v > 0 ? Math.max(1, 72 * v / ticks[0]) : 0
    shapes.push({
      kind: "rect", rect: [step * (i + 0.5) - bar / 2, 79 - h, bar, h],
      radius: Math.min(bar / 2, h / 2, 2),
      fill: !v ? "border-weak" : index == null ? ink : index === i ? "text-chrome" : ink + "88",
    })
  })
  function inspect({ nx, inside }) {
    const i = inside === false || !Number.isFinite(nx) ? null
      : Math.max(0, Math.min(days.length - 1, Math.floor(nx * days.length)))
    if (state.day === i) return
    state.day = i
    changed.Fire()
  }
  const label = "Daily " + (money ? "cost in USD" : mode) + ". " + title + ": " + readout + ". " + explanations[mode]
  const axisColumn = ui.col({ key: "axis", w: axisWidth, h: height, align: "end", justify: "between", shrink: false },
    axisLabels.map(text => ui.text(text, muted)))
  const plot = ui.canvas({
    key: "daily", role: "img", label, grow: 1, minW: 0, h: height, viewBox: [w, height], shapes,
    onPointerMove: inspect, onPointerDown: inspect,
    onHover: event => { if (!event.entered) inspect({}) },
  })
  return panel([
    ui.row({
      key: "plot-" + mode + "-" + days.length + "-" + state.scope,
      w: "full", gap: 8, opacity: state.plotOpacity,
      enter: motion && state.plotOpacity === 1 ? "fade spring:0.16:0" : "none", exit: "none",
    }, [axisColumn, plot]),
    dates(axisWidth, peak),
  ])
}
