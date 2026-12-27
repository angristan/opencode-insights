import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

const src = await Bun.file(import.meta.dir + "/gui/init.js").text()
const statsSrc = await Bun.file(import.meta.dir + "/gui/stats.js").text()
const chartSrc = await Bun.file(import.meta.dir + "/gui/chart.js").text()
const paletteSrc = await Bun.file(import.meta.dir + "/gui/palette.js").text()
const dashboardSrc = await Bun.file(import.meta.dir + "/gui/dashboard.js").text()
const now = Date.parse("2026-03-30T12:23:00Z")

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
  range: { to: now }, sessions: 2, subagents: 1, prompts: 4, steps: 15, cost: 0.015,
  tokens: { ...tokens, input: 3400, output: 780, reasoning: 150, cache: { read: 23000, write: 0 } },
  activity: [{ date: "2026-03-24", steps: 5 }, { date: "2026-03-30", steps: 10 }],
  models: [model("alpha", "shared", 4), model("beta", "shared", 6), model("alpha", "shared", 5, "high")],
}

// OpenCode v2.6.7 oc-2 avatar and surface colors, in Sources palette order.
function themeFixture(dark = true) {
  const names = ["orange", "yellow", "cyan", "green", "red", "pink", "blue", "purple"]
  const avatars = dark
    ? ["723d22", "68552b", "005a6e", "196130", "7a1f23", "8c2d61", "263fa9", "361f83"]
    : ["ee7330", "e7af36", "0096b8", "2eaf5a", "d92e3c", "e4429e", "3250df", "623be2"]
  const colors = {
    "bg-base": dark ? "#161616" : "#ffffff", "text-chrome": dark ? "#fafafa" : "#161616",
    "surface-1": dark ? "#242424" : "#fafafa", "surface-2": dark ? "#2e2e2e" : "#f2f2f2",
    "border-base": dark ? "#ffffff1a" : "#0000001a", "text-muted": dark ? "#aeaeae" : "#5c5c5c",
    "status-success": "#6bd98b", "status-info": "#769fe5", "status-warning": "#e0ab72",
    ...Object.fromEntries(names.map((name, i) => ["avatar-" + name, "#" + avatars[i] + "ff"])),
  }
  return { Current: () => ({ id: "oc-2" }), IsDark: () => dark, Resolve: name => colors[name] }
}

function paletteModule() {
  const palette = { exports: null as any }
  runInNewContext(paletteSrc, { module: palette })
  return palette.exports
}

function fixture() {
  let time = now, frame, leave
  const clock = class extends Date { static now() { return time } }
  const reads = [], opened = []
  let dayResult, bounded, reduced = false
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
    box: (props, children = []) => stack("box", props, children),
    canvas: props => ({ kind: "canvas", ...props }),
    tabs: props => ({ kind: "tabs", ...props }),
    segmented: props => ({ kind: "segmented", ...props }),
  }
  const environment = {
    Theme: themeFixture(),
    App: { ReducedMotion: () => reduced },
    Server: {
      EncodeUri: encodeURIComponent,
      Resource(path, version, options) {
        reads.push({ path, version, ...options })
        const params = new URL(path, "https://example.test").searchParams
        if (params.has("to")) {
          const from = Number(params.get("from")), to = Number(params.get("to"))
          if (to === now && from < new Date(now).setHours(0, 0, 0, 0)) return bounded ?? response
          return dayResult(from, to)
        }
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
  modules["./palette.js"] = paletteModule()
  const dashboard = { exports: null as any }
  runInNewContext(dashboardSrc, { module: dashboard, require: name => modules[name] })
  modules["./dashboard.js"] = dashboard.exports
  const chart = { exports: null as any }
  runInNewContext(chartSrc, { module: chart, require: name => modules[name] })
  modules["./chart.js"] = chart.exports
  const module = { exports: null as any }
  runInNewContext(src, { module, Date: clock, require: name => modules[name],
    setTimeout: (fn, delay) => {
      if (delay === 115) { leave = () => { leave = undefined; fn() }; return 3 }
      if (delay === 16) { frame = fn; return 2 }
      timer = fn
      return 1
    },
    clearTimeout: id => { if (id === 3) leave = undefined; else if (id === 2) frame = undefined; else timer = undefined } })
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
    leave: () => leave, frame: () => frame, advance(ms) { time += ms; const tick = frame; frame = undefined; tick?.() },
    timer: () => timer, dispose, version: () => version, hide: () => { visible = false },
    daily: fn => { dayResult = fn }, bounded: value => { bounded = value }, reduce: () => { reduced = true },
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
  expect(texts(tree)).toContain("3.4K tokens")
  expect(texts(tree)).toContain("23K tokens")
  expect(texts(tree)).toContain("$0.02 USD")
  expect(find(tree, "breakdown").children.at(-1).key).toBe("Tokens and cost")
  expect(find(tree, "readout").help).toContain(url.searchParams.get("timezone"))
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
  expect(reads.at(-1).path).toContain("&project=p%2Fa%26b")
  for (const days of ["30", "90", "7"]) {
    find(render(224), "range").onChange({ value: days })
    const chart = find(render(224), "daily")
    expect(chart.viewBox).toEqual([152, 86])
    expect(chart.shapes.filter(s => s.kind === "rect")).toHaveLength(Number(days))
    expect(reads.at(-1).path).toContain("from=" + statsModule().period(now, Number(days)).from)
  }
  route({ id: "s1", serverId: "two", projectId: "other" })
  set({ status: "loading" })
  expect(find(render(), "pending").label).toBe("Loading usage")
  expect(find(render(), "measure").value).toBe("responses")
  expect(find(render(), "daily")).toBeUndefined()
  expect(texts(render())).not.toContain("shared")
  expect(reads.at(-1).server).toBe("two")
  expect(reads.at(-1).path).toContain("&project=other")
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
  expect(texts(render()).join(" ")).toContain("2026-03-26 0 responses")
  chart.onPointerDown({ nx: 1 })
  expect(texts(render()).join(" ")).toContain("2026-03-30 10 responses")
  chart.onHover({ entered: false })
  expect(texts(render()).join(" ")).toContain("7 days 15 responses")
  expect(reads.at(-1).version).toBe(reads[0].version)
})

test("model rows merge variants, separate providers and show the selected breakdown", () => {
  const { render } = fixture()
  const model = find(render(), "Expand alpha / shared")
  expect(texts(model)).toEqual(["shared", "alpha", "9 responses", "60%"])
  expect(texts(find(render(), "Expand beta / shared"))).toEqual(["shared", "beta", "6 responses", "40%"])
  expect(texts(render())).not.toContain("2.2K tokens")
  model.onPress()
  expect(texts(render())).toContain("2.2K tokens")
  expect(texts(render())).toContain("<$0.01 USD")
  expect(texts(render())).toContain("15K tokens")
  find(render(), "Collapse alpha / shared").onPress()
  expect(texts(render())).not.toContain("2.2K tokens")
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
  expect(texts(render())).not.toContain("Responses by model")
  set({ status: "ready", json: { ...empty, tokens: { ...empty.tokens, input: 123 } } })
  expect(texts(render()).join(" ")).toContain("Input 123")
  expect(texts(render())).not.toContain("Responses by model")
})

test("UTC fallback includes today and crosses year boundaries", () => {
  const { period } = statsModule(null)
  expect(period(Date.parse("2026-01-02T00:01Z"), 3)).toEqual({
    starts: ["2025-12-31", "2026-01-01", "2026-01-02"].map(d => Date.parse(d + "T00:00Z")),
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

test("the chart, icon and disclosure use stable keys and respect reduced motion", async () => {
  const { render, panel, reduce } = fixture()
  expect(panel.icon).toBe("usage-bars")
  expect(panel.mobile.icon).toBe(panel.icon)
  expect(await Bun.file(import.meta.dir + "/gui/icons/" + panel.icon + ".svg").text()).toContain("currentColor")
  const tree = render()
  expect(texts(find(tree, "axis"))).toEqual(["20", "15", "10", "5", "0"])
  expect(find(tree, "plot").enter).toBe("none")
  find(tree, "daily").onPointerMove({ nx: 0.25 })
  expect(find(render(), "plot")).toBeDefined()
  find(render(), "Expand alpha / shared").onPress()
  expect(find(render(), "details").enter).toContain("fade")
  expect(find(render(), "arrow").rotate).toBe(90)
  reduce()
  expect(find(render(), "details").enter).toBe("none")
  expect(find(render(), "plot").enter).toBe("none")
  expect(find(render(), JSON.stringify(["alpha", "shared"])).layout).toBeFalsy()
})

test("first load reserves the headline, tabs, map and plot without displaying fake readings", () => {
  for (const width of [224, 392, 440, 700]) {
    const { set, render, frame } = fixture()
    set({ status: "loading" })
    const pending = render(width)
    expect(texts(pending).join(" ")).not.toMatch(/Loading|…|%|USD|shared/)
    expect(find(pending, "pending").role).toBe("status")
    expect(find(pending, "map").children[0].h).toBe(width >= 550 ? 96 : 88)
    expect(nodes(find(pending, "breakdown")).some(n => n.onPress)).toBe(false)
    expect(frame()).toBeUndefined()
    set({ status: "ready", json: data })
    const ready = render(width)
    for (const key of ["headline", "map", "breakdown"]) {
      expect(find(ready, key).opacity).toBeLessThan(1)
    }
    const layout = tree => [
      tree.children.map(n => n.key),
      find(tree, "headline").kind,
      find(tree, "headline").children.map(n => n.h ?? n.minH),
      find(tree, "chart").children.map(n => n?.key),
      find(tree, "map").children[0].h,
      (find(tree, "pending") ?? find(tree, "daily")).h,
    ]
    expect(layout(pending)).toEqual(layout(ready))
    expect(find(ready, "pending")).toBeUndefined()
  }
})

test("loading daily figures fades only the plot and refreshing it keeps the old readings opaque", () => {
  const { render, set, frame, daily, advance } = fixture()
  set({ status: "loading" })
  find(render(), "measure").onChange({ value: "tokens" })
  expect(find(render(), "measure").value).toBe("tokens")
  daily(() => ({ status: "loading" }))
  set({ status: "ready", json: data })
  expect(find(render(), "headline").opacity).toBeLessThan(1)
  advance(32)
  const partial = find(render(), "headline").opacity
  expect(partial).toBeLessThan(1)
  expect(find(render(), "pending").label).toBe("Loading daily totals")
  expect(texts(render()).join(" ")).not.toMatch(/Loading|…/)
  expect(texts(render())).toContain("27.3K tokens")
  const today = statsModule().period(now, 7).starts[6]
  const complete = from => from === today ? dailyResult(20000, 0.012) : dailyResult(7330, 0.003)
  daily(complete)
  const plot = "plot"
  expect(find(render(), plot).opacity).toBeLessThan(partial)
  expect(find(render(), "headline").opacity).toBe(partial)
  advance(110)
  expect(find(render(), plot).opacity).toBeLessThan(1)
  for (const key of ["map", "headline", "breakdown"]) expect(find(render(), key).opacity).toBe(1)
  advance(150)
  find(render(), "Refresh usage").onPress()
  set({ status: "loading" })
  expect(find(render(), plot).opacity).toBe(1)
  set({ status: "ready", json: data })
  daily(() => ({ status: "loading" }))
  expect(find(render(), "pending")).toBeUndefined()
  expect(find(render(), plot).opacity).toBe(1)
  daily(complete)
  expect(find(render(), plot).opacity).toBe(1)
  expect(frame()).toBeUndefined()
})

test("uncached plots fade on the frame clock, stop on close and skip motion when requested", () => {
  const { set, render, panel, frame, advance, reduce } = fixture()
  function load() {
    set({ status: "loading" })
    render()
    set({ status: "ready", json: data })
    return find(render(), "plot")
  }
  const plot = load()
  expect(plot.enter).toBe("none")
  expect(plot.opacity).toBeLessThan(1)
  advance(64)
  expect(find(render(), plot.key).opacity).toBeGreaterThan(plot.opacity)
  advance(90)
  expect(find(render(), plot.key).opacity).toBe(1)
  expect(frame()).toBeUndefined()
  find(render(), "range").onChange({ value: "30" })
  load()
  expect(frame()).toBeDefined()
  panel.onClose()
  expect(frame()).toBeUndefined()
  reduce()
  find(render(), "range").onChange({ value: "7" })
  expect(load().opacity).toBe(1)
  expect(frame()).toBeUndefined()
})

function dailyResult(input, cost) {
  return { status: "ready", json: { data: { cost,
    tokens: { input, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  } } }
}

test("daily tokens and USD share reads, keep quiet days and separate project caches", () => {
  const { render, reads, daily } = fixture()
  const { starts } = statsModule().period(now, 7)
  const dayReads = () => reads.filter(r => r.path.includes("&to="))
  daily((from, to) => {
    expect(to).toBe(starts[starts.indexOf(from) + 1] ?? now)
    return from === starts[0] ? dailyResult(7330, 0.003) : dailyResult(20000, 0.012)
  })
  find(render(), "measure").onChange({ value: "tokens" })
  expect(dayReads()).toHaveLength(0)
  const tree = render()
  expect(texts(find(tree, "readout"))).toEqual(["7 days", "27.3K tokens"])
  expect(dayReads()).toHaveLength(2)
  expect(find(tree, "daily").shapes.slice(-7).map(s => s.rect[3])).toEqual([26.388, 0, 0, 0, 0, 0, 72])
  find(tree, "measure").onChange({ value: "cost" })
  const cost = render()
  expect(texts(find(cost, "axis"))).toEqual(["$0.02", "$0.015", "$0.01", "$0.005", "$0"])
  find(cost, "daily").onPointerDown({ nx: 0 })
  expect(texts(find(render(), "readout"))).toEqual(["2026-03-24", "$0.003 USD"])
  expect(dayReads()).toHaveLength(2)
  find(render(), "scope").onChange({ value: "project" })
  render()
  expect(dayReads()).toHaveLength(4)
  for (const r of dayReads().slice(-2)) {
    expect(r.path).toContain("&project=p%2Fa%26b&")
    expect(r.path).toContain("tools=none")
    expect(r.server).toBe("one")
  }
})

test("loading and failed daily reads leave the rest of the dashboard usable", () => {
  const { render, daily, set } = fixture()
  find(render(), "measure").onChange({ value: "tokens" })
  daily(() => ({ status: "loading" }))
  expect(find(render(), "pending").label).toBe("Loading daily totals")
  expect(texts(render())).toContain("Tokens by model")
  daily(() => ({ status: "error" }))
  expect(texts(render())).toContain("Daily totals unavailable. Try refreshing.")
  find(render(), "Refresh usage").onPress()
  daily(from => from === new Date(2026, 2, 30).getTime() ? dailyResult(20000, 0.012) : dailyResult(7330, 0.003))
  const old = find(render(), "daily").shapes.at(-1).rect[3]
  find(render(), "Refresh usage").onPress()
  set({ status: "loading" })
  expect(find(render(), "daily").shapes.at(-1).rect[3]).toBe(old)
  daily(() => ({ status: "loading" }))
  set({ status: "ready", json: { ...data, tokens: { ...data.tokens, input: 4400 } } })
  expect(find(render(), "daily").shapes.at(-1).rect[3]).toBe(old)
  expect(texts(find(render(), "readout"))).toContain("27.3K tokens")
  expect(texts(render())).toContain("3.4K tokens")
  daily(from => from === new Date(2026, 2, 30).getTime() ? dailyResult(8330, 0.003) : dailyResult(20000, 0.012))
  expect(find(render(), "daily").shapes.at(-1).rect[3]).toBeLessThan(old)
  expect(texts(find(render(), "readout"))).toContain("28.3K tokens")
  expect(texts(render())).toContain("4.4K tokens")
})

test("late usage on the same response updates bars, token categories and cost together", () => {
  const { render, daily, bounded, reads } = fixture()
  const { starts } = statsModule().period(now, 7)
  const corrected = { ...data, cost: 0.035, tokens: {
    input: 6034, output: 1285, reasoning: 206, cache: { read: 123009, write: 0 },
  } }
  const past = dailyResult(7330, 0.003)
  past.json.data.tokens = { input: 2000, output: 300, reasoning: 30, cache: { read: 5000, write: 0 } }
  const today = dailyResult(0, 0.032)
  today.json.data.tokens = { input: 4034, output: 985, reasoning: 176, cache: { read: 118009, write: 0 } }
  daily(from => from === starts[6] ? today : from === starts[0] ? past : dailyResult(0, 0))
  bounded({ status: "loading" })
  find(render(), "measure").onChange({ value: "tokens" })
  expect(find(render(), "pending").label).toBe("Loading daily totals")
  bounded({ status: "ready", json: { data: corrected } })
  const tree = render()
  expect(texts(find(tree, "readout"))).toContain("130.5K tokens")
  expect(texts(tree)).toContain("123K tokens")
  expect(reads.filter(r => r.path.includes("&to="))).toHaveLength(4)
  find(tree, "daily").onPointerMove({ nx: 1 })
  expect(texts(find(render(), "readout"))).toContain("123.2K tokens")
  find(render(), "measure").onChange({ value: "cost" })
  expect(texts(find(render(), "readout"))).toContain("$0.04 USD")
})

test("a refreshed total rechecks changed history once and uses the daily sum if drift persists", () => {
  const { render, daily, set, advance, timer, reads } = fixture()
  const { starts } = statsModule().period(now, 7)
  let input = 7330
  daily(from => from === starts[6] ? dailyResult(20000, 0.012)
    : from === starts[0] ? dailyResult(input, 0.003) : dailyResult(0, 0))
  find(render(), "measure").onChange({ value: "tokens" })
  expect(find(render(), "daily").shapes[5].rect[3]).toBeCloseTo(26.388)
  input = 8330
  advance(60000)
  timer()()
  set({ status: "ready", json: { ...data, tokens: { ...data.tokens, input: 4400 } } })
  expect(find(render(), "daily").shapes[5].rect[3]).toBeCloseTo(29.988)
  const past = () => reads.filter(r => r.path.includes("&from=" + starts[0] + "&to=" + starts[1]))
  expect(past()).toHaveLength(2)
  expect(past()[0].version).not.toEqual(past()[1].version)
  advance(60000)
  timer()()
  set({ status: "ready", json: { ...data, cost: 9 } })
  expect(texts(find(render(), "readout"))).toContain("28.3K tokens")
  expect(find(render(), "daily")).toBeDefined()
  expect(texts(render()).join(" ")).toContain("Input 28.3K tokens")
  expect(texts(render())).not.toContain("$9.00 USD")
  find(render(), "measure").onChange({ value: "cost" })
  expect(texts(find(render(), "readout"))).toContain("$0.02 USD")
  expect(past()).toHaveLength(3)
})

test("a failed range recheck keeps valid daily figures; a missing day is never counted as zero", () => {
  const { render, daily, bounded, panel } = fixture()
  const { starts } = statsModule().period(now, 7)
  bounded({ status: "error" })
  daily(from => from === starts[6] ? dailyResult(30000, 0.04) : dailyResult(0, 0))
  find(render(), "measure").onChange({ value: "tokens" })
  expect(texts(find(render(), "readout"))).toContain("30K tokens")
  expect(find(render(), "daily")).toBeDefined()
  panel.onFocus()
  daily(() => ({ status: "error" }))
  expect(texts(render())).toContain("Daily totals unavailable. Try refreshing.")
  expect(find(render(), "daily")).toBeUndefined()
})

test("daily reads limit concurrency and include tokens on days without responses", () => {
  const { render, daily, set } = fixture()
  set({ status: "ready", json: { ...data, activity: [], steps: 0, models: [] } })
  let pending = 0
  daily(() => { pending++; return { status: "loading" } })
  find(render(), "measure").onChange({ value: "tokens" })
  render()
  expect(pending).toBe(2)
  daily(from => from === new Date(2026, 2, 29).getTime() ? dailyResult(27330, 0.015) : dailyResult(0, 0))
  const bars = find(render(), "daily").shapes.slice(-7)
  expect(bars[5].rect[3]).toBeGreaterThan(0)
  expect(bars.filter(b => b.rect[3])).toHaveLength(1)
})

test("90 daily reads settle in pairs across DST and reuse completed weeks", () => {
  const { dailyUsage, period } = statsModule()
  const scope = { serverId: "one", path: "/stats?tools=none", version: "first", revision: 0 }
  const cache = new Map(), pending = new Set(), completed = new Set()
  const server = { Resource(path) {
    const params = new URL(path, "https://example.test").searchParams
    const start = Number(params.get("from"))
    const finish = Number(params.get("to"))
    const next = new Date(start)
    next.setDate(next.getDate() + 1)
    expect(finish).toBe(Math.min(next.getTime(), now))
    if (completed.has(start)) return dailyResult(1, 0)
    pending.add(start)
    return { status: "loading" }
  } }
  function load(n, version) {
    return dailyUsage(server, { ...scope, version, period: period(now, n) }, {
      range: { to: now }, daily: Array(n).fill({ steps: 1 }), cost: 0,
      tokens: { input: n, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    }, cache)
  }
  for (let i = 0; i < 45; i++) {
    expect(load(90, "first").status).toBe("loading")
    expect(pending.size).toBe(2)
    for (const date of pending) completed.add(date)
    pending.clear()
  }
  expect(load(90, "first").values).toHaveLength(90)
  completed.clear()
  expect(load(7, "second").status).toBe("loading")
  expect([...pending]).toEqual([new Date(2026, 2, 30).getTime()])
})

test("model colors follow provider and model across ranks, filters and fresh windows", () => {
  const f = fixture()
  function color(tree, provider, id) {
    const row = find(tree, "Expand " + provider + " / " + id)
    const tile = find(tree, "tile-" + JSON.stringify([provider, id]))
    const ink = nodes(row).find(n => n.icon === "models").color
    expect(nodes(tile).find(n => n.icon === "models").color).toBe(ink)
    return { ink, fill: tile.children[0].fill, border: tile.children[0].border }
  }
  const first = color(f.render(), "alpha", "shared")
  expect(color(f.render(), "beta", "shared")).not.toEqual(first)
  find(f.render(), "range").onChange({ value: "30" })
  f.set({ status: "ready", json: { ...data, models: [model("beta", "shared", 10), model("alpha", "shared", 5)] } })
  expect(color(f.render(), "alpha", "shared")).toEqual(first)
  find(f.render(), "scope").onChange({ value: "project" })
  f.set({ status: "ready", json: { ...data, models: [model("alpha", "shared", 15, "custom")] } })
  expect(color(f.render(), "alpha", "shared")).toEqual(first)
  expect(color(fixture().render(), "alpha", "shared")).toEqual(first)
})

test("all eight avatar hues adapt to the theme and keep icons legible", () => {
  const palette = paletteModule()
  function light(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
    return 0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const dark of [true, false]) {
    const theme = themeFixture(dark)
    const tones = palette(theme)
    const models = Array.from({ length: 8 }, (_, i) => tones.model(JSON.stringify(["local", "atlas-" + i])))
    expect(new Set(models.map(m => m.ink)).size).toBe(8)
    // The pair ["alpha","shared"] maps to orange with Sources' code-point hash.
    expect(tones.model('["alpha","shared"]').ink).toBe(dark ? "#a88978" : "#d86a2d")
    expect(tones.model('["custom-🪻","atlas"]')).toBe(models[7])
    expect(tones.model('["a/b","c"]')).not.toBe(tones.model('["a","b/c"]'))
    for (const tone of [...models, tones.other]) {
      const ratio = light(tone.icon) / light(tone.top)
      expect(dark ? ratio : 1 / ratio).toBeGreaterThanOrEqual(6.4)
    }
  }
})

test("crossing a gutter moves the highlight directly and a genuine leave restores selection", () => {
  const { render, leave, version } = fixture()
  const a = () => find(render(), "Expand alpha / shared")
  const b = () => find(render(), "Expand beta / shared")
  const tile = () => find(render(), 'tile-["alpha","shared"]')
  const peer = () => find(render(), 'tile-["beta","shared"]').children[0]
  const paint = peer().gradient
  tile().onHover({ entered: true })
  const active = version()
  tile().onHover({ entered: false })
  expect(leave()).toBeDefined()
  expect(version()).toBe(active)
  expect(a().fill).toBe("surface-1")
  expect(peer().gradient).toEqual(paint)
  a().onHover({ entered: true })
  expect(leave()).toBeUndefined()
  expect(version()).toBe(active)
  a().onHover({ entered: false })
  b().onHover({ entered: true })
  expect(leave()).toBeUndefined()
  expect(version()).toBe(active + 1)
  expect(b().fill).toBe("surface-1")
  b().onHover({ entered: false })
  leave()()
  expect(b().fill).toBeUndefined()
  tile().onPress()
  b().onHover({ entered: true })
  b().onHover({ entered: false })
  leave()()
  expect(tile().children[0].borderWidth).toBe(1)
  expect(find(render(), "Collapse alpha / shared")).toBeDefined()
})

test("presses, filters and panel teardown cancel deferred hover changes", () => {
  for (const action of ["select", "range", "scope", "measure", "hide", "close", "dispose"]) {
    const { render, panel, dispose, leave, daily } = fixture()
    daily(() => ({ status: "loading" }))
    const row = find(render(), "Expand alpha / shared")
    row.onHover({ entered: true })
    row.onHover({ entered: false })
    expect(leave()).toBeDefined()
    if (action === "select") find(render(), "Expand beta / shared").onPress()
    if (action === "range") find(render(), "range").onChange({ value: "30" })
    if (action === "scope") find(render(), "scope").onChange({ value: "project" })
    if (action === "measure") find(render(), "measure").onChange({ value: "tokens" })
    if (action === "hide") render(440, false)
    if (action === "close") panel.onClose()
    if (action === "dispose") dispose()
    expect(leave()).toBeUndefined()
    if (action === "select") expect(find(render(), "Collapse beta / shared").fill).toBe("surface-1")
  }
})

test("revisiting a filter reuses its resource version and cached plots stay opaque", () => {
  const { render, reads, daily, frame, advance } = fixture()
  const first = render()
  const original = reads.at(-1)
  for (const [control, value] of [["range", "30"], ["scope", "project"], ["range", "7"], ["scope", "all"]]) {
    find(render(), control).onChange({ value })
    const plot = find(render(), "plot")
    expect(plot.enter).toBe("none")
    expect(plot.opacity).toBe(1)
  }
  expect(reads.at(-1)).toEqual(original)
  const today = statsModule().period(now, 7).starts[6]
  daily(from => from === today ? dailyResult(20000, 0.012) : dailyResult(7330, 0.003))
  for (const value of ["tokens", "cost", "responses"]) {
    find(render(), "measure").onChange({ value })
    const plot = find(render(), "plot")
    expect(plot.key).toBe(find(first, "plot").key)
    expect(plot.enter).toBe("none")
    expect(plot.opacity).toBe(1)
    expect(frame()).toBeUndefined()
  }
  advance(60000)
  render()
  expect(reads.at(-1).version).not.toBe(original.version)
})

test("models with a shared hue still highlight and expand independently", () => {
  const { render, set } = fixture()
  set({ status: "ready", json: { ...data, models: [model("local", "atlas-0", 8), model("local", "atlas-8", 7)] } })
  const tile = i => find(render(), "tile-" + JSON.stringify(["local", "atlas-" + i]))
  expect(tile(0).children[0].fill).toBe(tile(8).children[0].fill)
  tile(8).onHover({ entered: true })
  expect(tile(0).children[0].borderWidth).toBe(0.5)
  expect(tile(8).children[0].borderWidth).toBe(1)
  tile(8).onPress()
  expect(find(render(), "Expand local / atlas-0")).toBeDefined()
  expect(find(render(), "Collapse local / atlas-8")).toBeDefined()
})

test("metric changes rerank the treemap and ledger, with shared hover and selection", () => {
  const { render, set, daily } = fixture()
  const a = { ...model("openai", "atlas", 12), tokens: dailyResult(200, 0).json.data.tokens, cost: 0 }
  const b = { ...model("mistral", "boreal", 3), tokens: dailyResult(800, 0).json.data.tokens, cost: 2 }
  set({ status: "ready", json: { ...data, models: [a, b], cost: 2 } })
  daily(from => from === new Date(2026, 2, 30).getTime() ? dailyResult(27330, 2) : dailyResult(0, 0))
  const rows = tree => nodes(tree).filter(n => /^(Expand|Collapse) /.test(n.label))
  const tiles = tree => nodes(find(tree, "map")).filter(n => n.key?.startsWith("tile-"))
  const first = render(700)
  expect(rows(first)[0].label).toBe("Expand openai / atlas")
  expect(tiles(first)[0].help).toContain("12 responses · 80%")
  const color = nodes(tiles(first)[0]).find(n => n.icon === "usage-openai").color
  tiles(first)[0].onHover({ entered: true })
  expect(rows(render(700))[0].fill).toBe("surface-1")
  tiles(first)[0].onHover({ entered: false })
  rows(render(700))[1].onHover({ entered: true })
  expect(tiles(render(700))[1].children[0].borderWidth).toBe(1)
  tiles(render(700))[1].onPress()
  expect(rows(render(700))[1].label).toBe("Collapse mistral / boreal")
  find(render(700), "measure").onChange({ value: "tokens" })
  const byTokens = render(700)
  expect(rows(byTokens)[0].label).toBe("Expand mistral / boreal")
  expect(tiles(byTokens)[0].help).toContain("800 tokens · 80%")
  expect(nodes(tiles(byTokens)[1]).find(n => n.icon === "usage-openai").color).toBe(color)
  expect(find(byTokens, "details")).toBeUndefined()
  find(byTokens, "measure").onChange({ value: "cost" })
  const byCost = render(700)
  expect(tiles(byCost)).toHaveLength(1)
  expect(tiles(byCost)[0].help).toContain("$2.00 USD · 100%")
  expect(rows(byCost)).toHaveLength(2)
  expect(texts(rows(byCost)[1])).toContain("$0.00 USD")
})

test("small models roll up without losing access, and zero-cost activity stays readable", () => {
  const { render, set, daily } = fixture()
  const models = Array.from({ length: 14 }, (_, i) => ({ ...model("local", "long-model-id-" + i, i ? 1 : 87), cost: 0 }))
  set({ status: "ready", json: { ...data, steps: 100, models, cost: 0 } })
  for (const width of [224, 320, 440, 700]) {
    const tree = render(width)
    expect(find(tree, "tile-other").help).toContain("13 other models · 13 responses · 13%")
    expect(find(tree, "Expand local / long-model-id-13")).toBeUndefined()
    expect(find(tree, "Show all 14 models")).toBeDefined()
  }
  find(render(), "tile-other").onPress()
  expect(find(render(), "Expand local / long-model-id-13")).toBeDefined()
  find(render(), "Show fewer models").onPress()
  expect(find(render(), "Expand local / long-model-id-13")).toBeUndefined()
  daily(from => dailyResult(from === new Date(2026, 2, 30).getTime() ? 27330 : 0, 0))
  find(render(), "measure").onChange({ value: "cost" })
  expect(find(render(), "map")).toBeUndefined()
  expect(texts(render())).toContain("Cost by model")
  expect(texts(render()).join(" ")).not.toMatch(/NaN|Infinity/)
})

test("treemap fills the tray at each width and keeps tiny shares accessible from the list", () => {
  const { render, set, reduce } = fixture()
  reduce()
  for (const steps of [[41, 32, 12, 9, 4, 2], [999999, 1], [1], [70, 30]]) {
    const models = steps.map((n, i) => model("openai", "atlas-" + i, n))
    set({ status: "ready", json: { ...data, models } })
    for (const width of [224, 392, 550, 720]) {
      const tree = render(width)
      const map = find(tree, "map").children[0]
      const leaves = nodes(map).filter(n => n.key?.startsWith("tile-"))
      expect(leaves.reduce((n, tile) => n + tile.w * tile.h, 0)).toBe(map.w * map.h)
      for (const leaf of leaves) {
        expect(Math.min(leaf.w, leaf.h)).toBeGreaterThan(2)
        expect(leaf.hoverTransition).toBe(0)
      }
      if (steps.length === 2) {
        expect(Math.abs(leaves[0].w / map.w - steps[0] / (steps[0] + steps[1]))).toBeLessThan(0.005)
        expect(find(tree, "Expand openai / atlas-1")).toBeDefined()
      }
    }
  }
})

test("compact rows keep namesakes distinct, and hover clears after leaving the panel", () => {
  const { render, set, panel } = fixture()
  expect(find(render(), "Expand alpha / shared").kind).toBe("col")
  for (const id of ["alpha", "beta"]) {
    const provider = nodes(find(render(224), "Expand " + id + " / shared")).find(n => n.text === id)
    expect(provider.wrap).toBe(true)
    expect(provider.w).toBe("full")
  }
  set({ status: "ready", json: { ...data, models: [model("openai", "atlas", 12), model("mistral", "boreal", 3)] } })
  expect(find(render(320), "Expand openai / atlas").kind).toBe("col")
  const row = () => find(render(), "Expand openai / atlas")
  expect(row().kind).toBe("row")
  row().onHover({ entered: true })
  expect(row().fill).toBe("surface-1")
  panel.onClose()
  panel.onFocus()
  expect(row().fill).toBeUndefined()
})
