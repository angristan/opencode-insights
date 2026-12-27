// The stats API groups by calendar date. Use UTC for both the query and the
// chart if the host cannot supply an IANA zone.
function period(now, count) {
  const zone = typeof Intl !== "undefined" && Intl.DateTimeFormat
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC"
  const today = new Date(now)
  const days = []
  const starts = []
  for (let i = count - 1; i >= 0; i--) {
    const date = zone === "UTC"
      ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i))
      : new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    // Local midnight may be a different UTC date. Preserve the calendar day
    // across daylight-saving changes, including 23- and 25-hour days.
    const ms = date.getTime()
    const offset = zone === "UTC" ? 0 : date.getTimezoneOffset() * 60000
    days.push(new Date(ms - offset).toISOString().slice(0, 10))
    starts.push(ms)
  }
  return { from: starts[0], starts, days, zone }
}

function validTokens(t) {
  return [t?.input, t?.output, t?.reasoning, t?.cache?.read, t?.cache?.write].every(count)
}

function count(n) {
  return Number.isSafeInteger(n) && n >= 0
}

function addTokens(target, source) {
  target.input += source.input
  target.output += source.output
  target.reasoning += source.reasoning
  target.cache.read += source.cache.read
  target.cache.write += source.cache.write
}

function summarize(data, days) {
  if (!data || ![data.sessions, data.subagents, data.prompts, data.steps].every(count) ||
      !validTokens(data.tokens) || !Number.isFinite(data.cost) ||
      !Array.isArray(data.activity) || !Array.isArray(data.models)) return null

  const daily = new Map()
  for (const item of data.activity) {
    if (!count(item?.steps) || typeof item.date !== "string") return null
    daily.set(item.date, item.steps)
  }

  // OpenCode returns separate rows for variants of the same provider/model.
  const models = new Map()
  for (const item of data.models) {
    const model = item?.model
    if (typeof model?.providerID !== "string" || typeof model.id !== "string" ||
        !count(item.steps) || !validTokens(item.tokens) || !Number.isFinite(item.cost)) return null
    const key = JSON.stringify([model.providerID, model.id])
    const row = models.get(key) || {
      key, provider: model.providerID, id: model.id, steps: 0, cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    }
    row.steps += item.steps
    row.cost += item.cost
    addTokens(row.tokens, item.tokens)
    models.set(key, row)
  }
  return {
    ...data,
    daily: days.map(date => ({ date, steps: daily.get(date) || 0 })),
    models: Array.from(models.values()).sort((a, b) => b.steps - a.steps),
  }
}

function summarizeTools(tools) {
  const valid = row => [row?.calls, row?.succeeded, row?.failed, row?.unfinished].every(count) &&
    row.calls === row.succeeded + row.failed + row.unfinished
  if (tools?.mode !== "detail" || !valid(tools.totals) || !Array.isArray(tools.usage)) return null
  const names = new Set()
  // OpenCode counts unnamed calls in the totals only.
  const remaining = { ...tools.totals }
  for (const row of tools.usage) {
    if (!valid(row) || !row.calls || typeof row.name !== "string" || !row.name || names.has(row.name)) return null
    names.add(row.name)
    for (const key of ["succeeded", "failed", "unfinished"]) {
      remaining[key] -= row[key]
      if (remaining[key] < 0) return null
    }
  }
  return { totals: tools.totals, usage: tools.usage.slice().sort((a, b) => b.calls - a.calls) }
}

function tokenTotal(t) {
  return t.input + t.output + t.reasoning + t.cache.read + t.cache.write
}

// The range endpoint only breaks responses down by day. Ask for the other
// two measures together, with at most two pending reads in the current view.
// Resource redraws the view when a read completes. Keep only the numbers.
function dailyUsage(server, context, data, cache) {
  const { serverId, path, period, version } = context
  const { starts, days } = period
  const today = days.length - 1
  const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
  const values = new Array(days.length)
  let pending = 0, cost = 0
  let failed = false, reused = false
  const reconciled = () => tokenTotal(tokens) === tokenTotal(data.tokens) && Math.abs(cost - data.cost) < 1e-8

  function read(i) {
    const start = starts[i]
    const end = starts[i + 1] ?? data.range?.to
    const stamp = i === today ? version : start + ":" + context.revision
    let row = cache.get(start)
    if (row?.stamp !== stamp) {
      if (pending >= 2 || failed) return
      const url = path + "&from=" + start + (end > start ? "&to=" + end : "")
      const result = server.Resource(url, stamp, { server: serverId })
      if (result.status === "loading") {
        pending++
        return
      }
      const value = result.json?.data ?? result.json
      if (result.status !== "ready" || !validTokens(value?.tokens) || !Number.isFinite(value.cost)) {
        failed = true
        return
      }
      row = { stamp, version, tokens: value.tokens, cost: value.cost }
      cache.set(start, row)
    }
    if (row.version !== version) reused = true
    values[i] = { tokens: tokenTotal(row.tokens), cost: row.cost }
    addTokens(tokens, row.tokens)
    cost += row.cost
  }

  // Fetch active days first. Compaction can also use tokens on a day with
  // no responses, so skip the other dates only if the totals reconcile.
  const quiet = []
  for (let i = today; i >= 0; i--) {
    if (data.daily[i].steps) read(i)
    else quiet.push(i)
  }
  // The range filters by message creation time, but the server records
  // usage at completion. Refresh the same interval before scanning quiet
  // dates or invalidating history when today's response just finished.
  if (!failed && !pending && !reconciled() && data.daily[today].steps && data.range?.to > starts[today]) {
    const url = path + "&from=" + starts[0] + "&to=" + data.range.to
    const result = server.Resource(url, version, { server: serverId })
    if (result.status === "loading") return { status: "loading" }
    if (result.status === "ready") data = summarize(result.json?.data ?? result.json, days) ?? data
  }
  if (!failed && !pending) {
    if (reconciled()) {
      for (const i of quiet) values[i] = { tokens: 0, cost: 0 }
    } else {
      for (const i of quiet) read(i)
    }
  }
  if (failed) return { status: "error" }
  if (pending) return { status: "loading" }
  if (!reconciled() && reused) return { status: "recheck" }
  // Independent reads can still disagree. The bars and their breakdown
  // always use the same complete set of daily measurements.
  return { status: "ready", values, data: reconciled() ? data : { ...data, tokens, cost } }
}

module.exports = { period, summarize, summarizeTools, tokenTotal, dailyUsage }
