// Adapted from OpenCode v2.6.7's Sources and Context panels (see LICENSE.icons).
// Sources uses this order and FNV-1a over Unicode code points. The key here is
// the same [providerID, modelID] JSON pair that stats.js uses to merge variants.
const avatars = ["orange", "yellow", "cyan", "green", "red", "pink", "blue", "purple"]

function slot(key) {
  let hash = 2166136261
  for (const ch of key) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0
  return hash % avatars.length
}

function mix(a, b, weight) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * weight))
}

function hex(rgb) {
  return "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("")
}

function luminance(rgb) {
  const [r, g, b] = rgb.map(v => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Keep the bar's hue and lift just the icon toward the foreground until
// it reaches Context's 6.4:1 target against the tile's top edge.
function iconColor(dot, top, target) {
  const bg = luminance(top) + 0.05
  function readable(color) {
    const fg = luminance(color) + 0.05
    return Math.max(fg / bg, bg / fg) >= 6.4
  }
  if (readable(dot)) return dot
  let low = 0, high = 1
  for (let i = 0; i < 10; i++) {
    const mid = (low + high) / 2
    if (readable(mix(dot, target, mid))) high = mid
    else low = mid
  }
  return mix(dot, target, high)
}

let cached
module.exports = function palette(theme) {
  const dark = theme.IsDark()
  const key = theme.Current().id + ":" + dark
  if (cached?.key === key) return cached

  // Theme.Resolve returns #RRGGBBAA. Composite translucent theme tokens
  // before blending so a faint border stays faint in either scheme.
  const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
  const bg = rgb(theme.Resolve("bg-base"))
  function flat(name) {
    const color = theme.Resolve(name)
    return mix(bg, rgb(color), parseInt(color.slice(7) || "ff", 16) / 255)
  }
  const text = flat("text-chrome")
  const target = dark ? text : [22, 22, 22]
  const tray = flat("surface-1")
  const base = dark ? mix(tray, flat("surface-2"), 0.45) : tray
  const border = flat("border-base")

  function tone(name, lift = 0.40, wash = 0.14) {
    const dot = mix(flat(name), target, dark ? lift : lift * 0.25)
    const fill = mix(base, dot, dark ? wash : wash * 0.7)
    const top = dark ? mix(fill, [255, 255, 255], 0.06) : fill
    return {
      ink: hex(dot), icon: hex(iconColor(dot, top, target)),
      fill: hex(fill), top: hex(top), dim: hex(mix(tray, fill, 0.42)),
      edge: hex(mix(border, dot, dark ? 0.20 : 0.18)),
    }
  }

  const models = avatars.map(name => tone("avatar-" + name))
  // Daily metrics and token categories keep their independent color meanings.
  const accent = name => hex(mix(rgb(theme.Resolve(name)), text, dark ? 0.29 : 0.22))
  cached = {
    key, model: id => models[slot(id)], other: tone("text-muted", 0.15, 0.08),
    responses: accent("status-success"), tokens: accent("status-info"), cost: accent("avatar-orange"),
    reasoning: accent("status-warning"), read: accent("avatar-purple"), write: accent("avatar-cyan"),
  }
  return cached
}
