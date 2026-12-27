import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

const src = await Bun.file(import.meta.dir + "/gui/init.js").text()
const statsSrc = await Bun.file(import.meta.dir + "/gui/stats.js").text()
const now = Date.parse("2026-03-30T12:23:00Z")
const clock = class extends Date { static now() { return now } }

function statsModule(intl = Intl) {
  const module = { exports: {} as any }
  runInNewContext(statsSrc, { module, Intl: intl === null ? undefined : intl })
  return module.exports
}

const tokens = { input: 1100, output: 250, reasoning: 43, cache: { read: 7500, write: 0 } }
function model(providerID, id, steps, variant = "default") {
  return { model: { providerID, id, variant }, steps, cost: 0.002, tokens }
}
const data = {
  sessions: 2, subagents: 1, prompts: 4, steps: 15, cost: 0.015,
  tokens: { ...tokens, input: 3400, output: 780, reasoning: 150, cache: { read: 23000, write: 0 } },
  activity: [{ date: "2026-03-24", steps: 5 }, { date: "2026-03-30", steps: 10 }],
  models: [model("alpha", "shared", 4), model("beta", "shared", 6), model("alpha", "shared", 5, "high")],
}

function fixture() {
  const reads = [], opened = []
  let panel, command, generation = 0, version = 0, timer, dispose, visible = true
  let response = { status: "ready", json: { data } }
  let session = { id: "s1", projectId: "p/a&b", serverId: "one" }
  // Rune claims each child when its parent is built, even for discarded rows.
  const placed = new WeakSet()
  function stack(kind, props, children) {
    for (const child of children) {
      if (child == null) continue
      if (placed.has(child)) throw new Error("a node can only be placed once")
      placed.add(child)
    }
    return { kind, ...props, children }
  }
  const ui = {
    text: (text, props) => ({ kind: "text", text, ...props }),
    row: (props, children) => stack("row", props, children),
    col: (props, children) => stack("col", props, children),
    icon: (icon, props) => ({ kind: "icon", icon, ...props }),
    box: props => ({ kind: "box", ...props }),
    canvas: props => ({ kind: "canvas", ...props }),
    segmented: props => ({ kind: "segmented", ...props }),
  }
  const environment = {
    Server: {
      EncodeUri: encodeURIComponent,
      Resource(path, version, options) {
        reads.push({ path, version, ...options })
        return { ...response, generation }
      },
    },
    Sessions: { Routed: () => session },
    Layout: { OpenPanel: id => opened.push(id), PanelState: () => visible ? "visible" : "listed" },
    I18n: {
      Number: (n, opts) => new Intl.NumberFormat("en-US", {
        style: opts?.style, currency: opts?.currency, maximumFractionDigits: opts?.maxFraction,
      }).format(n),
      Locale: () => ({ id: "en" }),
    },
  }
  const modules = { "@opencode/ui": ui, "@opencode/plugin": { defineWindow: fn => fn }, "./stats.js": statsModule() }
  const module = { exports: null as any }
  runInNewContext(src, { module, Date: clock, require: name => modules[name],
    setTimeout: fn => { timer = fn; return 1 }, clearTimeout: () => { timer = undefined } })
  module.exports({
    Disposing: { Connect: fn => { dispose = fn } },
    GetService: name => environment[name],
    AddPanel: spec => { panel = spec },
    AddCommand: spec => { command = spec },
    CreateSignal: () => ({ Fire() { version++ }, Version: () => version }),
  })
  let last, tree
  const view = { Memo(key, token, build) {
    if (last !== token) { tree = build(); last = token }
    return tree
  } }
  const render = (width = 440, active = true) => panel.render(view, { width, active, sessionId: session.id })
  return { panel, command, reads, opened, render,
    timer: () => timer, dispose, version: () => version, hide: () => { visible = false },
    route: value => { session = value },
    set: value => { response = value; generation++ },
  }
}

function nodes(node) {
  return node ? [node, ...(node.children || []).flatMap(nodes)] : []
}
function texts(node) { return nodes(node).map(n => n.text).filter(Boolean) }
function find(node, key) { return nodes(node).find(n => n.key === key || n.label === key) }

test("filters survive resizing across the wide layout breakpoint", () => {
  const { render } = fixture()
  find(render(224), "range").onChange({ value: "30" })
  for (const width of [439, 440, 564, 224]) {
    const toolbar = render(width).children[0]
    expect(toolbar.kind).toBe(width >= 440 ? "row" : "col")
    expect(find(toolbar, "range").value).toBe("30")
    expect(find(toolbar, "scope").value).toBe("all")
    expect(find(toolbar, "Refresh usage")).toBeDefined()
  }
})

test("only the active dashboard requests aggregate stats from the routed server", () => {
  const { render, reads, opened, command, panel } = fixture()
  expect(command.slash.name).toBe("local-stats")
  command.run()
  expect(opened).toEqual([panel.id])
  expect(render(440, false)).toBeNull()
  expect(reads).toEqual([])
  const tree = render()
  expect(reads[0].server).toBe("one")
  const url = new URL(reads[0].path, "https://example.test")
  expect(find(tree, "scope").showLabels).toBe(true)
  expect(find(tree, "range").showLabels).toBe(true)
  expect(url.pathname).toBe("/api/experimental/session/stats")
  expect(url.searchParams.get("tools")).toBe("none")
  expect(url.searchParams.has("project")).toBe(false)
  expect(texts(tree)).toContain("3.4K")
  expect(texts(tree)).toContain("23K")
  expect(texts(tree)).toContain("$0.02")
  expect(render()).toBe(tree)
  find(tree, "Refresh usage").onPress()
  render()
  expect(reads.at(-1).version).not.toBe(reads[0].version)
})

test("redraws only while visible and cancels pending timers on close and disposal", () => {
  const { render, timer, panel, dispose, version, hide } = fixture()
  expect(timer()).toBeUndefined()
  render()
  const first = timer()
  render()
  expect(timer()).toBe(first)
  first()
  expect(version()).toBe(1)
  render()
  hide()
  timer()()
  expect(version()).toBe(1)
  render()
  panel.onClose()
  expect(timer()).toBeUndefined()
  render()
  dispose()
  expect(timer()).toBeUndefined()
})

test("project and range controls follow the routed session without leaking previous results", () => {
  const { render, reads, route, set } = fixture()
  find(render(), "scope").onChange({ value: "project" })
  render(224)
  expect(reads.at(-1).path).toEndWith("&project=p%2Fa%26b")
  for (const days of ["30", "90", "7"]) {
    find(render(224), "range").onChange({ value: days })
    const chart = find(render(224), "daily")
    expect(chart.viewBox).toEqual([196, 86])
    expect(chart.shapes.filter(s => s.kind === "rect")).toHaveLength(Number(days))
    expect(reads.at(-1).path).toContain("from=" + statsModule().period(now, Number(days)).from)
  }
  route({ id: "s1", serverId: "two", projectId: "other" })
  set({ status: "loading" })
  expect(texts(render())).toContain("Loading usage…")
  expect(texts(render())).not.toContain("shared")
  expect(reads.at(-1).server).toBe("two")
  expect(reads.at(-1).path).toEndWith("&project=other")
  route({ id: "s2", serverId: "two" })
  expect(find(render(), "scope")).toBeUndefined()
  expect(reads.at(-1).path).not.toContain("project=")
})

test("chart includes inactive days and allows inspection without changing the request version", () => {
  const { render, reads } = fixture()
  const chart = find(render(), "daily")
  const bars = chart.shapes.filter(s => s.kind === "rect")
  expect(bars).toHaveLength(7)
  expect(bars[0].rect[3]).toBe(bars[6].rect[3] / 2)
  expect(bars[2].fill).toBe("border-weak")
  chart.onPointerMove({ nx: 0.3 })
  expect(texts(render()).join(" ")).toContain("2026-03-26 0")
  chart.onPointerDown({ nx: 1 })
  expect(texts(render()).join(" ")).toContain("2026-03-30 10")
  chart.onHover({ entered: false })
  expect(texts(render()).join(" ")).toContain("Model steps 15")
  expect(reads.at(-1).version).toBe(reads[0].version)
})

test("model rows merge variants, separate providers and show the selected breakdown", () => {
  const { render } = fixture()
  const model = find(render(), "Expand alpha / shared")
  expect(texts(model)).toEqual(["shared", "alpha", "9"])
  expect(texts(find(render(), "Expand beta / shared"))).toEqual(["shared", "beta", "6"])
  expect(texts(render())).not.toContain("2.2K")
  model.onPress()
  expect(texts(render())).toContain("2.2K")
  expect(texts(render())).toContain("<$0.01")
  expect(texts(render())).toContain("15K")
  find(render(), "Collapse alpha / shared").onPress()
  expect(texts(render())).not.toContain("2.2K")
})

test("separates unavailable data, empty activity and prompt-only sessions", () => {
  const { set, render } = fixture()
  for (const response of [{ status: "error" }, { status: "ready", json: { ...data, models: [null] } }]) {
    set(response)
    expect(texts(render())).toContain("Usage unavailable. Try refreshing.")
    expect(find(render(), "Refresh usage")).toBeDefined()
  }
  const empty = { sessions: 0, subagents: 0, steps: 0, prompts: 0, models: [], activity: [], cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } }
  set({ status: "ready", json: empty })
  expect(texts(render())).toContain("No activity in this period.")
  set({ status: "ready", json: { ...empty, sessions: 1, prompts: 1 } })
  expect(texts(render()).join(" ")).toContain("Prompts 1")
  expect(texts(render())).not.toContain("Steps by model")
  set({ status: "ready", json: { ...empty, tokens: { ...empty.tokens, input: 123 } } })
  expect(texts(render()).join(" ")).toContain("Input 123")
  expect(texts(render())).not.toContain("Steps by model")
})

test("UTC fallback includes today and crosses year boundaries", () => {
  const { period } = statsModule(null)
  expect(period(Date.parse("2026-01-02T00:01Z"), 3)).toEqual({
    from: Date.parse("2025-12-31T00:00Z"), zone: "UTC", days: ["2025-12-31", "2026-01-01", "2026-01-02"],
  })
})

test("local day boundaries follow the provider of calendar dates", () => {
  const { period } = statsModule()
  const result = period(now, 7)
  expect(result.days).toEqual(["2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30"])
  expect(result.from).toBe(new Date(2026, 2, 24).getTime())
  if (result.zone === "Europe/Paris") expect(result.from).toBe(Date.parse("2026-03-23T23:00Z"))
})
