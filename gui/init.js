const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { period, summarize } = require("./stats.js")

const body = { size: 13, lineHeight: 18, tracking: -0.04, color: "text-chrome" }
const muted = { size: 12, lineHeight: 16, color: "text-muted" }
const button = { role: "button", focusable: true, radius: 5, hover: "surface-hover", press: "surface-press" }
const ranges = ["7", "30", "90"]

function metric(label, value, help) {
  return ui.row({ w: "full", align: "center", gap: 8, help }, [
    ui.text(label, { ...muted, grow: 1, shrink: true, minW: 0, wrap: true }),
    ui.text(value, { ...body, tabular: true, noWrap: true }),
  ])
}

function section(title, rows) {
  return ui.col({ w: "full", gap: 9 }, [
    ui.text(title, { ...body, weight: "medium" }),
    ...rows,
  ])
}

function chart(data, width, state, changed, number) {
  const days = data.daily
  const peak = Math.max(...days.map(day => day.steps))
  const step = width / days.length
  const bar = Math.min(30, step * 0.72)
  const shapes = []
  for (const y of [2, 43, 84]) {
    shapes.push({ kind: "line", from: [0, y], to: [width, y], color: "border-weak", width: 1 })
  }
  days.forEach((day, i) => {
    const h = Math.max(2, 82 * day.steps / (peak || 1))
    shapes.push({
      kind: "rect", rect: [step * (i + 0.5) - bar / 2, 84 - h, bar, h],
      radius: Math.min(bar / 2, h / 2, 3),
      fill: !day.steps ? "border-weak" : state.day == null || state.day === i ? "icon-base" : "icon-weak",
    })
  })
  function inspect({ nx, inside }) {
    const i = inside === false || !Number.isFinite(nx) ? null
      : Math.max(0, Math.min(days.length - 1, Math.floor(nx * days.length)))
    if (state.day === i) return
    state.day = i
    changed.Fire()
  }
  const selected = days[state.day]
  const label = number(data.steps) + " model steps over " + days.length + " days. Peak: " +
    number(peak) + " steps in a day."
  return ui.col({ w: "full", gap: 6 }, [
    metric(selected ? selected.date : "Model steps", number(selected ? selected.steps : data.steps),
      "One assistant step per model response, including subagents. A prompt can take several steps."),
    ui.canvas({
      key: "daily", role: "img", label, w: "full", h: 86, viewBox: [width, 86], shapes,
      onPointerMove: inspect, onPointerDown: inspect,
      onHover: event => { if (!event.entered) inspect({}) },
    }),
    ui.row({ w: "full", justify: "between" }, [
      ui.text(days[0].date.slice(5), muted),
      ui.text("Today", muted),
    ]),
  ])
}

module.exports = plugin.defineWindow(ctx => {
  const server = ctx.GetService("Server")
  const sessions = ctx.GetService("Sessions")
  const layout = ctx.GetService("Layout")
  const i18n = ctx.GetService("I18n")
  const changed = ctx.CreateSignal()
  const state = { days: "7", scope: "all", model: null, day: null, version: 0 }
  const number = n => i18n.Number(n)
  let timer

  function stopTimer() {
    clearTimeout(timer)
    timer = undefined
  }
  ctx.Disposing.Connect(stopTimer)

  // Only the visible panel needs a fresh snapshot. A hidden tab stops
  // scheduling redraws and fetches again on focus.
  function schedule() {
    if (timer != null) return
    timer = setTimeout(() => {
      timer = undefined
      if (layout.PanelState("dashboard") === "visible") changed.Fire()
    }, 60000 - Date.now() % 60000)
  }

  function refresh() {
    state.day = null
    state.version++
    changed.Fire()
  }

  function compact(n) {
    const suffix = ["", "K", "M", "B", "T"]
    let index = 0
    while (n >= 999.95 && index < suffix.length - 1) {
      n /= 1000
      index++
    }
    return i18n.Number(n, { maxFraction: 1 }) + suffix[index]
  }

  function breakdown({ tokens, cost }) {
    const value = cost > 0 && cost < 0.01 ? "<$0.01" : i18n.Number(cost, { style: "currency", currency: "USD" })
    return [
      metric("Input", compact(tokens.input), number(tokens.input) + " uncached input tokens"),
      metric("Output", compact(tokens.output), number(tokens.output) + " visible output tokens"),
      metric("Reasoning", compact(tokens.reasoning), number(tokens.reasoning)),
      metric("Cache reads", compact(tokens.cache.read), number(tokens.cache.read)),
      metric("Cache writes", compact(tokens.cache.write), number(tokens.cache.write)),
      metric("Reported cost", value, "OpenCode may estimate cost from catalog prices. Subscription usage can appear as $0."),
    ]
  }

  function modelRow(model, total) {
    const open = state.model === model.key
    const share = total ? Math.min(1, model.steps / total) : 0
    const title = model.provider + " / " + model.id
    return ui.col({ key: model.key, w: "full", gap: 7 }, [
      ui.col({
        ...button, label: (open ? "Collapse " : "Expand ") + title, help: title,
        w: "full", gap: 6, py: 6, px: 6, mx: -6,
        onPress() { state.model = open ? null : model.key; changed.Fire() },
      }, [
        ui.row({ align: "center", gap: 6, w: "full" }, [
          ui.col({ grow: 1, shrink: true, minW: 0 }, [
            ui.text(model.id, { ...body, truncate: true }),
            ui.text(model.provider, { ...muted, truncate: true }),
          ]),
          ui.text(number(model.steps), { ...body, tabular: true }),
          ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
        ]),
        ui.row({ w: "full", h: 4, radius: 2, fill: "surface-3", clip: true }, [
          share > 0 ? ui.box({ grow: share, minW: 1, h: 4, fill: "surface-inverse", radius: 2 }) : null,
          share < 1 ? ui.box({ grow: 1 - share }) : null,
        ]),
      ]),
      ...(open ? breakdown(model) : []),
    ])
  }

  function filters(scope, project, width) {
    const range = ui.segmented({
      key: "range", showLabels: true, items: ranges.map(id => ({ id, label: id + "d" })), value: state.days,
      onChange({ value }) {
        if (!ranges.includes(value) || value === state.days) return
        state.days = value
        refresh()
      },
    })
    const projects = project ? ui.segmented({
      key: "scope", showLabels: true, items: [{ id: "all", label: "All projects" }, { id: "project", label: "This project" }],
      value: scope,
      onChange({ value }) {
        if ((value !== "all" && value !== "project") || value === scope) return
        state.scope = value
        state.model = null
        refresh()
      },
    }) : ui.text("All projects", muted)
    const reload = ui.row({
      ...button, label: "Refresh usage", help: "Refresh usage", w: 26, h: 26, align: "center", justify: "center",
      onPress: refresh,
    }, [ui.icon("refresh", { size: 14, color: "icon-base" })])
    const controls = ui.row({ w: "full", align: "center", justify: "between" }, [range, reload])
    return width < 400
      ? ui.col({ gap: 10, w: "full" }, [projects, controls])
      : ui.row({ w: "full", align: "center", justify: "between" }, [projects, range, reload])
  }

  ctx.AddCommand({
    id: "open", title: "Show local usage", requiresSession: true,
    keywords: "activity cost tokens models statistics", slash: { name: "local-stats" },
    run: () => layout.OpenPanel("dashboard"),
  })
  ctx.AddPanel({
    id: "dashboard", title: "Local usage", icon: "window-analytics", pane: "side",
    description: "Activity, tokens and reported cost on this server",
    mobile: { title: "Local usage", kind: "menu", order: 70, icon: "window-analytics" },
    onFocus: refresh,
    onClose: stopTimer,
    render(view, props) {
      const session = sessions.Routed()
      if (!session || session.id !== props.sessionId || props.active === false) return null
      schedule()
      const project = session.projectId
      const scope = project ? state.scope : "all"
      const pad = props.width < 380 ? 14 : 20
      const width = Math.max(130, (props.width || 440) - 2 * pad)
      const now = Date.now()
      const version = [session.serverId, session.id, project, scope, state.days, state.version, Math.floor(now / 60000)].join(":")
      if (state.query !== version) {
        state.query = version
        state.day = null
        state.period = period(now, Number(state.days))
      }
      const { from, zone, days } = state.period
      const path = "/api/experimental/session/stats?from=" + from + "&tools=none&timezone=" + server.EncodeUri(zone) +
        (scope === "project" ? "&project=" + server.EncodeUri(project) : "")
      const result = server.Resource(path, version, { server: session.serverId })
      const key = [version, result.generation, result.status, width, changed.Version(), i18n.Locale().id].join(":")
      return view.Memo("usage", key, () => {
        const rows = [filters(scope, project, width)]
        const data = result.status === "ready" && summarize(result.json?.data ?? result.json, days)
        if (!data) {
          rows.push(ui.text(result.status === "loading" ? "Loading usage…" : "Usage unavailable. Try refreshing.", { ...muted, wrap: true }))
        } else if (!data.steps && !data.prompts && !data.sessions && !data.subagents && !data.cost &&
            !data.tokens.input && !data.tokens.output && !data.tokens.reasoning &&
            !data.tokens.cache.read && !data.tokens.cache.write) {
          rows.push(ui.text("No activity in this period.", muted))
        } else {
          rows.push(chart(data, width, state, changed, number))
          rows.push(ui.col({ w: "full", gap: 8 }, [
            metric("Prompts", number(data.prompts)), metric("Sessions", number(data.sessions)),
            metric("Subagents", number(data.subagents)),
          ]))
          rows.push(section("Tokens and cost", breakdown(data)))
          if (data.models.length) rows.push(section("Steps by model", [
            ...data.models.map(model => modelRow(model, data.steps)),
            ui.text("Totals include compaction. Model rows exclude it.", { ...muted, wrap: true }),
          ]))
        }
        rows.push(ui.text("On this server · " + zone, { ...muted, wrap: true }))
        return ui.col({ key: "usage-scroll", w: "full", h: "full", scrollY: true, px: pad, py: 14, gap: 20 }, rows)
      })
    },
  })
})
