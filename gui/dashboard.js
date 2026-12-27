const ui = require("@opencode/ui")
const { tokenTotal } = require("./stats.js")

const body = { size: 13, lineHeight: 16, tracking: -0.04, color: "text-chrome" }
const sub = { size: 12, lineHeight: 16, tracking: -0.02, color: "text-muted" }
const micro = { size: 11, lineHeight: 14, color: "text-muted", tabular: true, noWrap: true }
const card = { w: "full", border: "border-weak", borderWidth: 0.5, radius: 6 }
const flexible = { grow: 1, shrink: true, minW: 0, truncate: true }
const colors = ["status-success", "status-info", "avatar-orange", "avatar-purple", "avatar-cyan", "avatar-pink", "status-warning"]
const names = { responses: "Responses", tokens: "Tokens", cost: "Cost" }
const icons = {
  openai: "usage-openai", "openai-codex": "usage-openai", mistral: "usage-mistral",
  google: "usage-google", "google-ai-plan": "usage-google", anthropic: "usage-anthropic",
  opencode: "usage-opencode", "opencode-go": "usage-opencode",
}

function palette(theme) {
  const dark = theme.IsDark()
  const rgb = name => theme.Resolve(name).slice(0, 7)
  const base = rgb("bg-base"), text = rgb("text-chrome")
  function blend(a, b, weight) {
    return "#" + [1, 3, 5].map(i => {
      const x = parseInt(a.slice(i, i + 2), 16), y = parseInt(b.slice(i, i + 2), 16)
      return Math.round(x + (y - x) * weight).toString(16).padStart(2, "0")
    }).join("")
  }
  const tray = blend(base, text, dark ? 0.065 : 0.035)
  return [...colors, "text-muted"].map(name => {
    const ink = blend(rgb(name), text, dark ? 0.29 : 0.22)
    const fill = blend(tray, ink, dark ? 0.16 : 0.10)
    return { ink, fill, dim: blend(tray, fill, 0.3), top: blend(fill, text, dark ? 0.05 : 0.025), edge: blend(fill, ink, 0.25) }
  })
}

function percent(share) {
  if (share <= 0) return "0%"
  if (share < 0.001) return "<0.1%"
  if (share < 0.01) return (share * 100).toFixed(1) + "%"
  return Math.round(share * 100) + "%"
}

function placeholder(w, h = 8) {
  return ui.box({ w, h, radius: 3, fill: "surface-3" })
}

function section(title, hint, children, help) {
  return ui.col({ key: title, w: "full", gap: 5 }, [
    ui.row({ w: "full", align: "center", gap: 6, h: 20 }, [
      ui.text(title, { ...sub, ...flexible, help }),
      hint ? ui.text(hint, micro) : null,
    ]),
    ...children,
  ])
}

function table(rows) {
  const children = []
  for (const row of rows) {
    if (children.length) children.push(ui.box({ w: "full", h: 0.5, fill: "border-weak" }))
    children.push(row)
  }
  return ui.col(card, children)
}

function cell(value, width, props) {
  return ui.row({ w: width, align: "center", justify: "end", shrink: false }, [
    ui.text(value, { ...props, noWrap: true, tabular: true }),
  ])
}

function bar(share, color, width) {
  return ui.box({ w: width, h: 3, radius: 1.5, fill: "surface-3", shrink: false }, [
    share > 0 ? ui.box({ w: Math.max(2, Math.round(width * share)), h: 3, radius: 1.5, fill: color }) : null,
  ])
}

function rank(models, mode, tones) {
  // Color follows the model across metric changes, even when the order flips.
  const ranked = models.map((model, i) => ({
    ...model, tone: tones[i % colors.length],
    icon: Object.prototype.hasOwnProperty.call(icons, model.provider) ? icons[model.provider] : "models",
    value: mode === "tokens" ? tokenTotal(model.tokens) : mode === "cost" ? model.cost : model.steps,
  })).sort((a, b) => b.value - a.value)
  const total = ranked.reduce((sum, item) => sum + item.value, 0)
  for (const item of ranked) item.share = total > 0 ? item.value / total : 0
  return { ranked, total }
}

// Bisect along the longer edge, balancing the sum of each half. Each leaf's
// area is proportional to the attributed amount, including the small tail.
function split(items, width, height, leaf) {
  if (items.length === 1) return leaf(items[0], width, height)
  const sum = items.reduce((n, item) => n + item.share, 0)
  let pos = 1, left = items[0].share
  while (pos < items.length - 1 && left * 2 + items[pos].share < sum) left += items[pos++].share
  const across = width >= height
  const span = across ? width : height
  const first = Math.max(3, Math.min(span - 3, Math.round(span * left / sum)))
  const w = across ? first : width, h = across ? height : first
  const children = [
    split(items.slice(0, pos), w, h, leaf),
    split(items.slice(pos), across ? width - first : width, across ? height : height - first, leaf),
  ]
  return across ? ui.row({ w: width, h: height }, children) : ui.col({ w: width, h: height }, children)
}

function dashboard(data, width, state, changed, format, motion, tones) {
  const mode = state.mode
  const { ranked, total } = rank(data?.models ?? [], mode, tones)
  const wide = width >= 510, narrow = width < 375
  const barW = Math.min(116, Math.round(width * (wide ? 0.2 : 0.15)))
  const amount = n => mode === "cost" ? format.cost(n).replace(" USD", "") : format.compact(n)
  const visible = ranked.filter(m => m.share > 0)
  const cap = narrow ? 4 : wide ? 7 : 5
  const head = visible.filter((m, i) => i < cap && (i === 0 || m.share >= (narrow ? 0.08 : 0.04)))
  const tail = visible.slice(head.length)
  const other = "other"
  const group = tail.length > 1
  // A sliver smaller than the gutter cannot carry a useful hit target.
  // Keep the original shares and every model in the ledger.
  const tailShare = tail.reduce((s, m) => s + m.share, 0)
  const tiles = tailShare < 0.008 ? head : head.concat(!group ? tail : [{
    key: other, id: "Other", icon: "outline-dots", tone: tones[colors.length],
    value: tail.reduce((s, m) => s + m.value, 0), share: tailShare,
  }])
  const inTail = key => group && tail.some(m => m.key === key)
  const selected = state.hover || state.model
  const focus = (selected === other && group) || visible.some(m => m.key === selected) ? selected : null
  const matches = key => key === focus || (key === other && inTail(focus)) || (focus === other && inTail(key))

  function actions(m) {
    return {
      role: "button", focusable: true, hoverTransition: motion ? 0.12 : 0,
      onHover({ entered }) {
        const next = entered ? m.key : state.hover === m.key ? null : state.hover
        if (state.hover === next) return
        state.hover = next
        changed.Fire()
      },
      onPress() {
        state.model = state.model === m.key ? null : m.key
        if (m.key === other) state.allModels = true
        changed.Fire()
      },
    }
  }

  function tile(m, w, h) {
    const focused = matches(m.key)
    const label = m.key === other ? tail.length + " other models" : m.provider + " / " + m.id
    const help = label + " · " + format[mode](m.value) + " · " + percent(m.share)
    const dim = focus && !focused
    const roomy = w >= 80 && h >= 50
    const info = w >= 32 && h >= 40
    const inner = []
    if (w >= 18 && h >= 18) {
      inner.push(ui.row({ align: "center", justify: roomy ? "start" : "center", gap: 4, w: "full" }, [
        ui.icon(m.icon, { size: 13, color: dim ? "icon-weak" : m.tone.ink }),
        roomy ? ui.text(m.id, { ...micro, ...flexible, color: dim ? "text-muted" : "text-chrome", weight: "medium" }) : null,
      ]))
      if (info) inner.push(ui.row({ align: "center", justify: roomy ? "start" : "center", gap: 5, w: "full" }, [
        ui.text(percent(m.share), { ...micro, size: roomy ? 14 : 11, lineHeight: 16, color: dim ? "text-muted" : "text-chrome", weight: "medium" }),
        w >= 108 ? ui.text(amount(m.value), { ...micro, ...flexible }) : null,
      ]))
    }
    return ui.box({ ...actions(m), key: "tile-" + m.key, w, h, pad: 1, clip: true, help, label: help }, [
      ui.col({
        w: "full", h: "full", radius: 4, borderWidth: focused ? 1 : 0.5,
        px: roomy ? 8 : 0, py: roomy ? 6 : info ? 3 : 0, justify: info ? "between" : "center",
        fill: dim ? m.tone.dim : m.tone.fill, gradient: dim ? undefined : [m.tone.top, m.tone.fill], angle: 180,
        border: focused ? m.tone.ink : m.tone.edge,
      }, inner),
    ])
  }

  function tokenRows(source) {
    const t = source.tokens, count = tokenTotal(t)
    const parts = [
      ["Input", t.input, "arrow-right", 1], ["Output", t.output, "arrow-up", 0],
      ["Reasoning", t.reasoning, "brain", 6], ["Cache reads", t.cache.read, "archive", 3],
      ["Cache writes", t.cache.write, "cloud-upload", 4],
    ]
    const rows = parts.map(([label, value, icon, index]) => {
      const share = count > 0 ? value / count : 0
      return ui.row({ w: "full", h: 28, px: narrow ? 6 : 11, gap: narrow ? 4 : 8, align: "center",
        help: label + " · " + format.number(value) + " tokens · " + percent(share) }, [
        width >= 246 ? ui.icon(icon, { size: 13, color: tones[index].ink }) : null,
        ui.text(label, { ...body, ...flexible, size: narrow ? 12 : 13 }),
        !narrow ? bar(share, tones[index].ink, barW) : null,
        cell(format.tokens(value), narrow ? 92 : 108, { ...body, size: narrow ? 12 : 13, weight: "medium" }),
        width >= 262 ? cell(percent(share), 40, micro) : null,
      ])
    })
    rows.push(ui.row({ w: "full", h: 30, px: narrow ? 6 : 11, align: "center", justify: "between",
      help: "OpenCode may estimate cost from catalog prices. Subscription usage can appear as $0." }, [
      ui.text("Reported cost", { ...sub, ...flexible }), ui.text(format.cost(source.cost), { ...body, tabular: true }),
    ]))
    return rows
  }

  const ids = new Set(ranked.map(m => m.id))
  const namesakes = ids.size < ranked.length
  const stacked = width < 360 || (!wide && namesakes)
  function modelRow(m) {
    const open = state.model === m.key
    const title = m.provider + " / " + m.id
    const active = matches(m.key)
    const value = format[mode](m.value)
    const props = {
      ...actions(m), label: (open ? "Collapse " : "Expand ") + title,
      help: title + " · " + value + " · " + percent(m.share),
      w: "full", px: narrow ? 7 : 10,
      hover: "surface-hover", press: "surface-press", fill: active ? "surface-1" : undefined,
    }
    const showProviderBelow = namesakes && width < 300
    const identity = [
      ui.icon(m.icon, { size: 14, color: m.tone.ink }),
      ui.text(m.id, { ...body, ...flexible, weight: active ? "medium" : "regular" }),
    ]
    const arrow = ui.row({ key: "arrow", rotate: open ? 90 : 0 }, [
      ui.icon("chevron-right", { size: 11, color: "icon-weak" }),
    ])
    const reading = [
      width >= 280 ? bar(m.share, focus && !active ? "icon-weak" : m.tone.ink, barW) : null,
      cell(value, mode === "responses" ? (wide ? 122 : 110) : 100,
        { ...body, size: wide ? 13 : 12, weight: "medium" }),
      cell(total ? percent(m.share) : "—", narrow ? 36 : 40, micro),
    ]
    const provider = width < 256 || showProviderBelow ? ui.box({ grow: 1 }) : ui.text(m.provider, { ...micro, ...flexible })
    const row = stacked
      ? ui.col({ ...props, gap: 2, py: 5 }, [
        ui.row({ w: "full", gap: 6, align: "center" }, [...identity, arrow]),
        showProviderBelow ? ui.text(m.provider, { ...micro, w: "full", noWrap: false, wrap: true }) : null,
        ui.row({ w: "full", gap: 5, align: "center" }, [provider, ...reading]),
      ])
      : ui.row({ ...props, h: 30, gap: wide ? 7 : 5, align: "center" }, [
        ...identity, wide ? ui.row({ w: Math.min(110, width * 0.16) }, [provider]) : null, ...reading, arrow,
      ])
    return ui.col({ key: m.key, w: "full", layout: motion }, [
      row,
      open ? ui.col({ key: "details", w: "full", py: 4, fill: "surface-1",
        enter: motion ? "fade spring:0.16:0" : "none", exit: "none" }, [
        ui.text(title + " · " + format.responses(m.steps), { ...sub, px: narrow ? 6 : 11, py: 4, w: "full", wrap: true }),
        ...tokenRows(m),
      ]) : null,
    ])
  }

  const mapHeight = wide ? 96 : 88
  const map = !data || total > 0 ? ui.box({
    ...card, key: "map", pad: 3, fill: "surface-1", opacity: state.summaryOpacity,
  }, [
    data ? split(tiles, Math.floor(width) - 6, mapHeight, tile)
      : ui.row({ w: "full", h: mapHeight, pad: 1, gap: 2 }, [
        ui.box({ grow: 3, h: "full", radius: 4, fill: "surface-2" }),
        ui.box({ grow: 2, h: "full", radius: 4, fill: "surface-2" }),
      ]),
  ]) : null
  const models = []
  if (!data) {
    const rows = [0.32, 0.25, 0.29, 0.22].map(fraction =>
      ui.row({ w: "full", h: stacked ? 44 : 30, px: 10, align: "center", gap: 8 }, [
        placeholder(13, 13), placeholder(Math.min(128, width * fraction)), ui.box({ grow: 1 }),
        placeholder(Math.min(72, width * 0.23)), width >= 260 ? placeholder(26) : null,
      ]))
    models.push(section(names[mode] + " by model", null, [table(rows)]))
  } else if (ranked.length) {
    const limit = 8
    const shown = state.allModels ? ranked : ranked.slice(0, limit)
    if (!state.allModels && ranked.slice(limit).some(m => m.key === state.model)) {
      shown.push(ranked.find(m => m.key === state.model))
    }
    const rows = shown.map(modelRow)
    if (ranked.length > limit) {
      const label = state.allModels ? "Show fewer models" : "Show all " + ranked.length + " models"
      rows.push(ui.row({ w: "full", px: 10, h: 28, role: "button", label, focusable: true, align: "center",
        hover: "surface-hover", onPress() {
          state.allModels = !state.allModels
          if (!state.allModels) state.model = state.hover = null
          changed.Fire()
        } }, [ui.text(label, sub)]))
    }
    const hint = width < 265 ? null : ranked.length + (ranked.length === 1 ? " model" : " models")
    models.push(section(names[mode] + " by model", hint, [table(rows)], "Model shares exclude compaction."))
  }
  const activity = [
    ["Prompts", data?.prompts, "speech-bubble"], ["Sessions", data?.sessions, "new-session"],
    ["Subagents", data?.subagents, "branch-out"],
  ].map(([label, value, icon]) => ui.row({ align: "center", gap: 5, h: 20, w: width < 290 ? "full" : undefined }, [
    width >= 375 ? ui.icon(icon, { size: 13, color: "icon-weak" }) : null, ui.text(label, sub),
    data ? ui.text(format.number(value), { ...body, weight: "medium", tabular: true }) : placeholder(22),
  ]))
  return {
    map,
    activity: width < 290 ? ui.col({ w: "full", gap: 3 }, activity) :
      ui.row({ w: "full", justify: "between", align: "center" }, activity),
    models,
    tokens: data ? section("Tokens and cost", format.tokens(tokenTotal(data.tokens)), [table(tokenRows(data))]) : null,
  }
}

module.exports = { dashboard, palette, placeholder }
