const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { dashboard, palette } = require("./dashboard.js")
const chart = require("./chart.js")
const { period, summarize, tokenTotal, dailyUsage } = require("./stats.js")

const muted = { size: 12, lineHeight: 16, color: "text-muted" }
const button = { role: "button", focusable: true, radius: 5, hover: "surface-hover", press: "surface-press" }
const ranges = ["7", "30", "90"]

module.exports = plugin.defineWindow(ctx => {
  const app = ctx.GetService("App")
  const theme = ctx.GetService("Theme")
  const server = ctx.GetService("Server")
  const sessions = ctx.GetService("Sessions")
  const layout = ctx.GetService("Layout")
  const i18n = ctx.GetService("I18n")
  const changed = ctx.CreateSignal()
  const history = new Map()
  let snapshot, revision = 0
  const state = { mode: "responses", days: "7", scope: "all", model: null, day: null, version: 0 }
  const number = n => i18n.Number(n)
  let timer, frame, pendingPlot, activePlot

  function stopFade() {
    if (frame != null) clearTimeout(frame)
    frame = activePlot = pendingPlot = undefined
    state.opacity = 1
  }

  function stopTimers() {
    state.hover = null
    clearTimeout(timer)
    timer = undefined
    stopFade()
  }
  ctx.Disposing.Connect(stopTimers)

  // OpenCode applies completed Resource reads without native transitions.
  // Fade a newly loaded plot on the frame clock; cached switches use enter.
  function transition(id, loading, ready, motion) {
    if (motion && ready && activePlot === id) return
    const reveal = motion && ready && pendingPlot === id
    stopFade()
    if (motion && loading) pendingPlot = id
    if (!reveal) return
    activePlot = id
    state.opacity = 0.2
    const start = Date.now()
    function tick() {
      const t = Math.min(1, Math.max(0, (Date.now() - start) / 140))
      state.opacity = 1 - 0.8 * (1 - t) ** 2
      frame = t < 1 ? setTimeout(tick, 16) : undefined
      changed.Fire()
    }
    frame = setTimeout(tick, 16)
  }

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

  function compact(n, digits = 1) {
    const suffix = ["", "K", "M", "B", "T"]
    let index = 0
    while (n >= 999.95 && index < suffix.length - 1) {
      n /= 1000
      index++
    }
    return i18n.Number(n, { maxFraction: digits }) + suffix[index]
  }

  const format = {
    number,
    compact: n => compact(n, 2),
    responses: n => number(n) + (n === 1 ? " response" : " responses"),
    tokens: n => compact(n) + (n === 1 ? " token" : " tokens"),
    cost: n => (n > 0 && n < 0.01 ? "<$0.01" : i18n.Number(n, { style: "currency", currency: "USD" })) + " USD",
    tickCost: n => "$" + i18n.Number(n, { maxFraction: 7 }),
  }

  function headline(data, width) {
    const values = {
      responses: format.responses(data.steps),
      tokens: format.tokens(tokenTotal(data.tokens)),
      cost: format.cost(data.cost),
    }
    const others = Object.keys(values).filter(id => id !== state.mode)
    const primary = ui.row({ align: "center", gap: 7 }, [
      ui.icon("usage-bars", { size: 16, color: "icon-base" }),
      ui.text(values[state.mode], { size: 16, lineHeight: 20, color: "text-chrome", weight: "medium", tabular: true }),
    ])
    const second = ui.row({ align: "center", wrap: true, gap: 6 }, [
      ui.text(values[others[0]], muted), ui.text("·", muted), ui.text(values[others[1]], muted),
    ])
    return width >= 440
      ? ui.row({ w: "full", align: "center", gap: 7 }, [primary, ui.text("·", muted), second])
      : ui.col({ w: "full", gap: 3 }, [primary, second])
  }

  function filters(scope, project, width) {
    const range = ui.segmented({
      key: "range", showLabels: true, items: ranges.map(id => ({ id, label: id + "d" })), value: state.days,
      onChange({ value }) {
        if (!ranges.includes(value) || value === state.days) return
        state.days = value
        state.hover = state.model = null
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
      onPress() {
        revision++
        history.clear()
        refresh()
      },
    }, [ui.icon("refresh", { size: 14, color: "icon-base" })])
    const row = { w: "full", align: "center", justify: "between" }
    if (width >= 400) return ui.row(row, [projects, range, reload])
    return ui.col({ gap: 10, w: "full" }, [projects, ui.row(row, [range, reload])])
  }

  ctx.AddCommand({
    id: "open", title: "Show local usage", requiresSession: true,
    keywords: "activity cost tokens models statistics", slash: { name: "local-stats" },
    run: () => layout.OpenPanel("dashboard"),
  })
  ctx.AddPanel({
    id: "dashboard", title: "Local usage", icon: "usage-bars", pane: "side",
    description: "Activity, tokens and reported cost on this server",
    mobile: { title: "Local usage", kind: "menu", order: 70, icon: "usage-bars" },
    onFocus: refresh,
    onClose: stopTimers,
    render(view, props) {
      const session = sessions.Routed()
      if (!session || session.id !== props.sessionId || props.active === false) {
        state.hover = null
        stopFade()
        return null
      }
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
      const base = "/api/experimental/session/stats?tools=none&timezone=" + server.EncodeUri(zone) +
        (scope === "project" ? "&project=" + server.EncodeUri(project) : "")
      const path = base + "&from=" + from
      const source = JSON.stringify([session.serverId, base])
      if (state.source !== source) {
        state.source = source
        state.allModels = false
        state.hover = state.model = null
        history.clear()
      }
      // Never show another project's figures. Refreshing the same period
      // keeps the last snapshot mounted so the scroll position survives.
      const query = source + ":" + from
      if (snapshot?.query !== query) snapshot = undefined
      const result = server.Resource(path, version, { server: session.serverId })
      if (result.status === "ready" && (snapshot?.version !== version || snapshot.generation !== result.generation)) {
        const data = summarize(result.json?.data ?? result.json, days)
        const previous = snapshot?.daily?.values ? { data: snapshot.data, daily: snapshot.daily } : undefined
        snapshot = data ? { query, version, generation: result.generation, data, previous } : undefined
      } else if (result.status === "error") snapshot = undefined
      const current = snapshot?.data
      const empty = current && !current.steps && !current.prompts && !current.sessions &&
        !current.subagents && !current.cost && !tokenTotal(current.tokens)
      const needsDays = state.mode !== "responses" && current && !empty
      if (needsDays && result.status === "ready" && (!snapshot.daily || snapshot.daily.status === "loading")) {
        const read = () => dailyUsage(server, {
          serverId: session.serverId, path: base, period: state.period, version, revision,
        }, current, history)
        snapshot.daily = read()
        if (snapshot.daily.status === "recheck") {
          revision++
          snapshot.daily = read()
        }
        if (snapshot.daily.status === "ready") snapshot.data = snapshot.daily.data
      }
      const waiting = needsDays && (!snapshot.daily || snapshot.daily.status === "loading")
      const shown = waiting && snapshot.previous ? snapshot.previous : snapshot
      const data = shown?.data
      const daily = shown?.daily ?? { status: "loading" }
      const motion = !app.ReducedMotion()
      const ready = data && !empty && (!needsDays || daily.status === "ready")
      const loading = !ready && (result.status === "loading" || waiting)
      transition(query + ":" + state.mode, loading, ready, motion)
      const key = [version, result.generation, result.status, snapshot?.daily?.status, motion,
        state.opacity, theme.Current().id, theme.IsDark(), width, changed.Version(), i18n.Locale().id].join(":")
      return view.Memo("usage", key, () => {
        const tones = palette(theme)
        const rows = [filters(scope, project, width)]
        if (!data && result.status === "loading") {
          rows.push(chart(null, daily, width, state, changed, format, motion, tones))
        } else if (!data) {
          rows.push(ui.text("Usage unavailable. Try refreshing.", { ...muted, wrap: true }))
        } else if (empty) {
          rows.push(ui.text("No activity in this period.", muted))
        } else {
          const parts = dashboard(data, width, state, changed, format, motion, tones)
          rows.push(headline(data, width))
          rows.push(chart(data, daily, width, state, changed, format, motion, tones, parts.map))
          rows.push(parts.activity, ...parts.models, parts.tokens)
          rows.push(ui.text("K = thousand · M = million · B = billion · T = trillion", { ...muted, size: 11, wrap: true }))
          if (data.models.length) rows.push(ui.text("Model shares exclude compaction. Reported costs may be estimates.", {
            ...muted, size: 11, wrap: true,
          }))
        }
        rows.push(ui.text("On this server · " + zone, { ...muted, wrap: true }))
        return ui.col({ key: "usage-scroll", w: "full", h: "full", scrollY: true, px: pad, py: 14, gap: 12 }, rows)
      })
    },
  })
})
