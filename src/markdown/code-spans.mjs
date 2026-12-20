// Inline code, found the same way whatever was read before it.
//
// The rules for links, images, notes, `~` and `^` look ahead for their closing mark
// and come back when there is none, so a text is not always read from left to right.
// The runs of backticks in it are therefore listed once, by length. The end of a piece
// of code is the next run as long as the one it starts with. The list is searched by
// halves, so long text with many backticks stays fast.

const BACKTICK = 0x60

// For each length, where the runs of that length start, in order.
function runsOf(src) {
  const runs = new Map()
  let at = src.indexOf('`')
  while (at !== -1) {
    let end = at + 1
    while (src.charCodeAt(end) === BACKTICK) end++
    const length = end - at
    if (!runs.has(length)) runs.set(length, [])
    runs.get(length).push(at)
    at = src.indexOf('`', end)
  }
  return runs
}

// The first of the sorted positions that is `from` or later, or -1.
function next(positions, from) {
  let low = 0
  let high = positions.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (positions[mid] < from) low = mid + 1
    else high = mid
  }
  return low < positions.length ? positions[low] : -1
}

export function codeSpans(md) {
  const runs = new WeakMap() // by the state of one inline text

  md.inline.ruler.at('backticks', (state, silent) => {
    const { src, pos: start, posMax } = state
    if (src.charCodeAt(start) !== BACKTICK) return false
    let open = start + 1
    while (open < posMax && src.charCodeAt(open) === BACKTICK) open++
    const length = open - start

    if (!runs.has(state)) runs.set(state, runsOf(src))
    const close = next(runs.get(state).get(length) || [], open)
    if (close === -1 || close + length > posMax) {
      if (!silent) state.pending += src.slice(start, open)
      state.pos = open
      return true
    }
    if (!silent) {
      const token = state.push('code_inline', 'code', 0)
      token.markup = src.slice(start, open)
      token.content = src
        .slice(open, close)
        .replace(/\n/g, ' ')
        .replace(/^ (.+) $/, '$1')
    }
    state.pos = close + length
    return true
  })
}
