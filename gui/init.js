const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const palette = require("./palette.js")
const { dashboard, placeholder } = require("./dashboard.js")
const { toolRows, rate } = require("./tools.js")
const chart = require("./chart.js")
const { period, summarize, summarizeTools, tokenTotal, dailyUsage } = require("./stats.js")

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
  let snapshot, toolSnapshot, revision = 0
  const state = { mode: "responses", days: "7", scope: "all", model: null, day: null, version: 0,
    hoverModel, clearHover, resetModels }
  const number = n => i18n.Number(n)
  const fades = new Map()
  let timer, frame, lastView, lastStage

  // Match Context's grace period across the small gaps between hit targets.
  // Switching directly to another model never paints an intermediate idle frame.
  let leaveTimer
  function clearHover() {
    if (leaveTimer != null) clearTimeout(leaveTimer)
    leaveTimer = undefined
    state.hover = null
  }
  function hoverModel(key, entered) {
    if (entered) {
      const previous = state.hover || state.model
      clearHover()
      state.hover = key
      if (previous !== key) changed.Fire()
    } else if (state.hover === key && leaveTimer == null) {
      leaveTimer = setTimeout(() => {
        leaveTimer = undefined
        state.hover = null
        if (state.model !== key) changed.Fire()
      }, 115)
    }
  }

  function resetModels() {
    clearHover()
    state.model = null
  }

  function stopFade() {
    if (frame != null) clearTimeout(frame)
    fades.clear()
    frame = lastView = lastStage = undefined
    state.summaryOpacity = state.plotOpacity = 1
  }

  function stopTimers() {
    clearHover()
    clearTimeout(timer)
    timer = undefined
    stopFade()
  }
  ctx.Disposing.Connect(stopTimers)

  // Resource reads complete without native transitions. Only fade in content
  // that replaces a placeholder; a refresh with visible data stays opaque.
  // Daily totals can arrive while the summary is still fading.
  function tick() {
    const now = Date.now()
    const progress = start => Math.min(1, Math.max(0, (now - start) / 140))
    for (const [key, start] of fades) {
      const t = progress(start)
      state[key] = 1 - 0.8 * (1 - t) ** 2
      if (t === 1) fades.delete(key)
    }
    frame = fades.size ? setTimeout(tick, 16) : undefined
    changed.Fire()
  }

  function fade(key) {
    state[key] = 0.2
    fades.set(key, Date.now())
    if (frame == null) frame = setTimeout(tick, 16)
  }

  function transition(id, stage, motion) {
    if (!motion || id !== lastView || stage == null || stage === "summary") stopFade()
    if (!motion) return
    if (lastStage === "summary") fade("summaryOpacity")
    if (stage === "ready" && (lastStage === "summary" || lastStage === "daily")) fade("plotOpacity")
    lastView = id
    lastStage = stage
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

  function measures(width, title) {
    const items = [
      { id: "responses", label: width < 245 ? "Resp." : "Responses" },
      { id: "tokens", label: width < 215 ? "Tok." : "Tokens" }, { id: "cost", label: "Cost" }, { id: "tools", label: "Tools" },
    ]
    const picker = ui.tabs({
      key: "measure", items, value: state.mode, variant: "underline", size: "small",
      onChange({ value }) {
        if (!items.some(item => item.id === value) || state.mode === value) return
        state.mode = value
        resetModels()
        state.day = null
        changed.Fire()
      },
    })
    const show = title && width >= 340
    return ui.row({ key: "measures", w: "full", align: "center", scrollX: width < 190,
      justify: show ? "between" : width < 190 ? "start" : "center" }, [
      show ? ui.text(title, muted) : null, picker,
    ])
  }

  function headline(data, width) {
    const tools = state.mode === "tools"
    const values = data && (tools ? {
      tools: number(data.calls) + (data.calls === 1 ? " tool call" : " tool calls"),
      success: data.succeeded + data.failed ? rate(data.succeeded, data.succeeded + data.failed) + " succeeded" : "No finished calls",
      failed: number(data.failed) + " failed" + (data.unfinished ? " · " + number(data.unfinished) + " unfinished" : ""),
    } : {
      responses: format.responses(data.steps),
      tokens: format.tokens(tokenTotal(data.tokens)),
      cost: format.cost(data.cost),
    })
    const others = values && Object.keys(values).filter(id => id !== state.mode)
    const primary = ui.row({ align: "center", gap: 7, h: 20 }, [
      ui.icon("usage-bars", { size: 16, color: "icon-base" }),
      values ? ui.text(values[state.mode], { size: 16, lineHeight: 20, color: "text-chrome", weight: "medium", tabular: true })
        : placeholder(Math.min(126, width - 24), 12),
    ])
    const stack = tools && width < 285
    const secondary = values ? [
      ui.text(values[others[0]], muted), stack ? null : ui.text("·", muted),
      ui.text(values[others[1]], { ...muted, wrap: true }),
    ] : [placeholder(68), placeholder(54)]
    const second = stack ? ui.col({ gap: 2, minH: 34 }, secondary)
      : ui.row({ align: "center", wrap: true, gap: 6, minH: 16 }, secondary)
    const props = { key: "headline", w: "full", opacity: state.summaryOpacity,
      help: tools ? "Success and failure rates use finished calls. OpenCode counts Code Mode as execute. Nested operations aren’t listed separately. Time zone: " + state.period.zone : undefined }
    return width >= (tools ? 510 : 440)
      ? ui.row({ ...props, align: "center", gap: 7 }, [primary, ui.text("·", muted), second])
      : ui.col({ ...props, gap: 3 }, [primary, second])
  }

  function filters(scope, project, width) {
    const range = ui.segmented({
      key: "range", showLabels: true, items: ranges.map(id => ({ id, label: id + "d" })), value: state.days,
      onChange({ value }) {
        if (!ranges.includes(value) || value === state.days) return
        state.days = value
        resetModels()
        changed.Fire()
      },
    })
    const projects = project ? ui.segmented({
      key: "scope", showLabels: true, items: [{ id: "all", label: "All projects" }, { id: "project", label: "This project" }],
      value: scope,
      onChange({ value }) {
        if ((value !== "all" && value !== "project") || value === scope) return
        state.scope = value
        resetModels()
        changed.Fire()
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
    keywords: "activity cost tokens models tools statistics", slash: { name: "local-stats" },
    run: () => layout.OpenPanel("dashboard"),
  })
  ctx.AddPanel({
    id: "dashboard", title: "Local usage", icon: "usage-bars", pane: "side",
    description: "Tool calls, activity, tokens and reported cost on this server",
    mobile: { title: "Local usage", kind: "menu", order: 70, icon: "usage-bars" },
    onFocus: refresh,
    onClose: stopTimers,
    render(view, props) {
      const session = sessions.Routed()
      if (!session || session.id !== props.sessionId || props.active === false) {
        clearHover()
        stopFade()
        return null
      }
      schedule()
      const project = session.projectId
      const scope = project ? state.scope : "all"
      const pad = props.width < 380 ? 14 : 20
      const width = Math.max(130, (props.width || 440) - 2 * pad)
      const now = Date.now()
      // Each filter already has its own URL and version. Only a refresh or
      // minute change should invalidate a filter we have just visited.
      const version = [session.serverId, session.id, project, scope, state.days, state.version, Math.floor(now / 60000)].join(":")
      if (state.query !== version) {
        state.query = version
        state.day = null
        state.period = period(now, Number(state.days))
      }
      const { from, zone, days } = state.period
      const tools = state.mode === "tools"
      const params = "&timezone=" + server.EncodeUri(zone) +
        (scope === "project" ? "&project=" + server.EncodeUri(project) : "")
      const base = "/api/experimental/session/stats?tools=" + (tools ? "detail" : "none") + params
      const path = base + "&from=" + from
      const source = JSON.stringify([session.serverId, params])
      if (state.source !== source) {
        state.source = source
        state.allModels = false
        resetModels()
        history.clear()
      }
      // Never show another project's figures. Refreshing the same period
      // keeps the last snapshot mounted so the scroll position survives.
      const query = source + ":" + from
      if (snapshot?.query !== query) snapshot = undefined
      if (toolSnapshot?.query !== query) toolSnapshot = undefined
      if (state.toolQuery !== query) {
        state.toolQuery = query
        state.tool = null
        state.allTools = false
      }
      const result = server.Resource(path, version, { server: session.serverId })
      const motion = !app.ReducedMotion()
      const memoKey = dailyStatus => [version, state.mode, result.generation, result.status, dailyStatus, motion,
        state.summaryOpacity, state.plotOpacity, theme.Current().id, theme.IsDark(), width, changed.Version(), i18n.Locale().id].join(":")
      const panel = rows => ui.col({ key: "usage-scroll", w: "full", h: "full", scrollY: true, px: pad, py: 14, gap: 12 }, rows)
      if (tools) {
        if (result.status === "ready" && (toolSnapshot?.version !== version || toolSnapshot.generation !== result.generation)) {
          const data = summarizeTools((result.json?.data ?? result.json)?.tools)
          toolSnapshot = data ? { query, version, generation: result.generation, data } : undefined
        } else if (result.status === "error") toolSnapshot = undefined
        const data = toolSnapshot?.data
        const pending = !data && result.status === "loading"
        transition(query + ":tools", pending ? "summary" : data ? "ready" : null, motion)
        return view.Memo("usage", memoKey(), () => {
          const rows = [filters(scope, project, width)]
          if (pending || data?.totals.calls) rows.push(headline(data?.totals, width))
          rows.push(measures(width, "Tool calls"))
          if (!pending && !data) rows.push(ui.text("Tool statistics unavailable. Try refreshing.", { ...muted, wrap: true }))
          else if (data && !data.usage.length) rows.push(ui.text(data.totals.calls ? "No named tools." : "No tool calls in this period.", muted))
          else rows.push(ui.col({ key: "tools", w: "full", opacity: state.summaryOpacity,
            role: pending ? "status" : undefined, label: pending ? "Loading tool statistics" : undefined },
            [toolRows(data, width, state, changed, format, palette(theme))]))
          return panel(rows)
        })
      }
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
      let stage = null
      if (!data && result.status === "loading") stage = "summary"
      if (data && !empty) {
        stage = needsDays ? daily.status : "ready"
        if (stage === "loading") stage = "daily"
      }
      transition(query + ":" + state.mode, stage, motion)
      return view.Memo("usage", memoKey(snapshot?.daily?.status), () => {
        const tones = palette(theme)
        const rows = [filters(scope, project, width)]
        if (empty || (!data && result.status !== "loading")) rows.push(measures(width))
        if (!data && result.status !== "loading") {
          rows.push(ui.text("Usage unavailable. Try refreshing.", { ...muted, wrap: true }))
        } else if (empty) {
          rows.push(ui.text("No activity in this period.", muted))
        } else {
          const parts = dashboard(data, width, state, changed, format, motion, tones)
          rows.push(headline(data, width))
          rows.push(ui.col({ w: "full", gap: 5 }, [
            measures(width, parts.map ? "Model mix" : "Activity"),
            chart(data, daily, width, state, changed, format, tones, parts.map),
          ]))
          rows.push(ui.col({ key: "breakdown", w: "full", gap: 12, opacity: state.summaryOpacity },
            [parts.activity, ...parts.models, parts.tokens]))
        }
        return panel(rows)
      })
    },
  })
})
