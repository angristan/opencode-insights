// The stats API groups by calendar date. Use UTC for both the query and the
// chart if the host cannot supply an IANA zone.
function period(now, count) {
  const zone = typeof Intl !== "undefined" && Intl.DateTimeFormat
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC"
  const today = new Date(now)
  const days = []
  let from
  for (let i = count - 1; i >= 0; i--) {
    const date = zone === "UTC"
      ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i))
      : new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    // Local midnight may be a different UTC date. Preserve the calendar day
    // across daylight-saving changes, including 23- and 25-hour days.
    const ms = date.getTime()
    const offset = zone === "UTC" ? 0 : date.getTimezoneOffset() * 60000
    days.push(new Date(ms - offset).toISOString().slice(0, 10))
    if (i === count - 1) from = ms
  }
  return { from, days, zone }
}

function validTokens(t) {
  return [t?.input, t?.output, t?.reasoning, t?.cache?.read, t?.cache?.write].every(count)
}

function count(n) {
  return Number.isSafeInteger(n) && n >= 0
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
    row.tokens.input += item.tokens.input
    row.tokens.output += item.tokens.output
    row.tokens.reasoning += item.tokens.reasoning
    row.tokens.cache.read += item.tokens.cache.read
    row.tokens.cache.write += item.tokens.cache.write
    models.set(key, row)
  }
  return {
    ...data,
    daily: days.map(date => ({ date, steps: daily.get(date) || 0 })),
    models: Array.from(models.values()).sort((a, b) => b.steps - a.steps),
  }
}

module.exports = { period, summarize }
