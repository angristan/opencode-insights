const ui = require("@opencode/ui")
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

module.exports = function chart(data, daily, width, state, changed, format, motion) {
  const mode = state.mode
  const money = mode === "cost"
  const days = data?.daily
  const values = mode === "responses" ? days?.map(day => day.steps) : daily.values?.map(day => day[mode])
  const index = values ? state.day : null
  const selected = index != null && days[index]
  const total = !data ? null : money ? data.cost : mode === "tokens" ? tokenTotal(data.tokens) : data.steps
  const value = selected ? values[index] : total
  const readout = value == null ? "…" : selected && money && value > 0 && value < 0.01
    ? format.tickCost(value) + " USD" : format[mode](value)
  const picker = ui.tabs({
    key: "measure", items: choices, value: mode, variant: "underline", size: "small",
    onChange({ value }) {
      if (!choices.some(item => item.id === value) || mode === value) return
      state.mode = value
      state.day = null
      changed.Fire()
    },
  })
  const title = selected ? selected.date : state.days + " days"
  const heading = ui.row({ key: "readout", w: "full", align: "center", justify: "between", gap: 4, help: explanations[mode] }, [
    ui.text(title, muted),
    ui.text(readout, { size: width < 210 ? 12 : 13, weight: "medium", lineHeight: 18, color: "text-chrome", tabular: true, noWrap: true }),
  ])
  const height = 114
  if (!values) {
    const message = !data ? "Loading usage…"
      : daily.status === "mismatch" ? "Daily figures don’t match the total. Try refreshing."
      : daily.status === "error" ? "Daily totals unavailable. Try refreshing." : "Loading daily totals…"
    return ui.col({ key: "chart", gap: 8, w: "full" }, [picker, heading,
      ui.col({ key: "pending", h: height + 22, w: "full", align: "center", justify: "center" }, [
        ui.text(message, { ...muted, noWrap: false, wrap: true }),
      ]),
    ])
  }
  const ticks = axis(Math.max(...values), money)
  const axisLabels = ticks.map(n => money ? format.tickCost(n) : format.compact(n))
  const axisWidth = Math.max(...axisLabels.map(text => text.length)) * 7 + 4
  const w = Math.max(1, width - axisWidth - 8)
  const step = w / days.length
  const bar = Math.min(32, step * 0.72)
  const shapes = ticks.map((_, i) => ({
    kind: "line", from: [0, 7 + i * 25], to: [w, 7 + i * 25], color: "border-weak", width: 1,
  }))
  values.forEach((v, i) => {
    const h = v > 0 ? Math.max(1, 100 * v / ticks[0]) : 0
    shapes.push({
      kind: "rect", rect: [step * (i + 0.5) - bar / 2, 107 - h, bar, h],
      radius: Math.min(bar / 2, h / 2, 3),
      fill: !v ? "border-weak" : index == null || index === i ? "icon-base" : "icon-weak",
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
  return ui.col({ key: "chart", gap: 8, w: "full" }, [
    picker, heading,
    ui.row({
      key: "plot-" + mode + "-" + days.length + "-" + state.scope,
      w: "full", gap: 8, opacity: state.opacity,
      enter: motion && state.opacity === 1 ? "fade spring:0.16:0" : "none", exit: "none",
    }, [axisColumn, plot]),
    ui.row({ w: "full", pl: axisWidth + 8, justify: "between" }, [
      ui.text(days[0].date, muted),
      ui.text("Today", muted),
    ]),
  ])
}
