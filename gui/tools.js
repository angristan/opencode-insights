const ui = require("@opencode/ui")
const { bar, cell, placeholder, table } = require("./dashboard.js")

const body = { size: 12, lineHeight: 16, color: "text-chrome", tabular: true }
const muted = { ...body, size: 11, color: "text-muted" }
const flexible = { grow: 1, shrink: true, minW: 0, truncate: true }
const limit = 12

function rate(count, calls) {
  if (!calls) return "—"
  const value = 100 * count / calls
  if (count && value < 0.01) return "<0.01%"
  if (count < calls && value > 99.99) return ">99.99%"
  return Number(value.toFixed(2)) + "%"
}

function duration(ms, number) {
  if (!Number.isFinite(ms) || ms < 0) return "—"
  if (ms < 1000) return number(ms) + " ms"
  const minutes = ms >= 60000
  return number(Math.round(ms / (minutes ? 600 : 10)) / 100) + (minutes ? " min" : " s")
}

function outcomes(row, number) {
  return [number(row.succeeded) + " succeeded", number(row.failed) + " failed", number(row.unfinished) + " unfinished"]
}

function toolRows(tools, width, state, changed, format, tones) {
  const { number } = format
  const stacked = width < 365
  const pad = width < 275 ? 6 : 9
  const gap = width < 275 ? 3 : 6
  const callsW = width < 275 ? 46 : 62
  const failedW = width < 275 ? 48 : 54
  const timeW = width < 275 ? 50 : 64
  const track = Math.max(0, Math.min(88, width - 2 * pad - 3 * gap - callsW - failedW - timeW - (stacked ? 2 : 116)))
  const line = { w: "full", gap, align: "center" }
  const header = ui.row({ ...line, h: 26, px: pad, help: "Bars show share of all calls. Failed is the percentage of finished calls that failed. Median uses calls with a recorded duration." }, [
    ui.text(stacked && width >= 215 ? "Share" : "Tool", { ...muted, ...flexible }),
    cell("Calls", callsW, muted), cell("Failed", failedW, muted), cell("Median", timeW, muted),
  ])
  if (!tools) return table([header, ...[0.32, 0.24, 0.29, 0.21, 0.26, 0.34].map(fraction =>
    ui.row({ ...line, px: pad, h: stacked ? 44 : 32 }, [
      placeholder(width * fraction), ui.box({ grow: 1 }), placeholder(36), placeholder(30), placeholder(34),
    ]))])

  function entry(tool) {
    const open = state.tool === tool.name
    const share = tool.calls / tools.totals.calls
    const failed = rate(tool.failed, tool.succeeded + tool.failed)
    const median = duration(tool.durationP50, number)
    const calls = number(tool.calls)
    const title = tool.name + " · " + calls + (tool.calls === 1 ? " call" : " calls") + " · " + rate(tool.calls, tools.totals.calls) + " of calls"
    const details = outcomes(tool, number).join(" · ")
    const failure = failed === "—" ? "No finished calls" : failed + " failed"
    const props = {
      w: "full", role: "button", focusable: true, label: (open ? "Collapse " : "Expand ") + title + " · " + failure + " · median " + median,
      help: title + "\n" + details + (tool.unfinished ? "\n" + failure + " (finished calls)" : ""), px: pad, hover: "surface-hover", press: "surface-press",
      fill: open ? "surface-1" : undefined,
      onPress() {
        state.tool = open ? null : tool.name
        changed.Fire()
      },
    }
    const identity = [
      ui.row({ rotate: open ? 90 : 0 }, [ui.icon("chevron-right", { size: 11, color: "icon-weak" })]),
      ui.text(tool.name, { ...body, ...flexible, size: 13, weight: open ? "medium" : "regular" }),
    ]
    const readings = [
      stacked ? ui.box({ grow: 1 }) : null,
      track >= 8 ? bar(share, tones.tokens, track) : null,
      cell(calls.length > (width < 275 ? 6 : 8) ? format.compact(tool.calls) : calls, callsW, { ...body, weight: "medium" }),
      cell(failed, failedW, { ...muted, color: tool.failed ? "status-danger-strong" : "text-muted" }),
      cell(median, timeW, muted),
    ]
    const row = stacked
      ? ui.col({ ...props, gap: 2, py: 5 }, [ui.row(line, identity), ui.row(line, readings)])
      : ui.row({ ...props, ...line, h: 32 }, [...identity, ...readings])
    return ui.col({ key: "tool-" + tool.name, w: "full" }, [
      row,
      open ? ui.col({ w: "full", px: pad, pb: 7, gap: 3, fill: "surface-1" }, [
        ui.text(title, { ...body, w: "full", wrap: true }),
        ui.text(details, { ...muted, w: "full", wrap: true }),
      ]) : null,
    ])
  }
  const rows = state.allTools ? tools.usage : tools.usage.slice(0, limit)
  const items = [header, ...rows.map(entry)]
  if (tools.usage.length > limit) {
    const label = state.allTools ? "Show fewer tools" : "Show all " + number(tools.usage.length) + " tools"
    items.push(ui.row({ role: "button", focusable: true, label, w: "full", h: 28, px: pad, align: "center", hover: "surface-hover",
      onPress() {
        state.allTools = !state.allTools
        if (!state.allTools) state.tool = null
        changed.Fire()
      } }, [ui.text(label, { ...body, color: "text-muted" })]))
  }
  return table(items)
}

module.exports = { toolRows, rate }
