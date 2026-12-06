// "Linked from" and the page's link graph, mounted via the `doc-after` slot.
//
// Both are resolved at build time into `backlinks` / `graph` frontmatter (see
// src/ingest/link-index.mjs) and exist only when the site sets `links:` — so
// this renders nothing on a site that has not asked for it.
//
// The graph is the page's neighbourhood only, drawn as plain SVG with a fixed
// radial layout: the page in the middle, its neighbours on an ellipse. No
// layout library and no simulation — the picture is the same on every visit.
import { defineComponent, h } from 'vue'
import { useData, withBase } from 'vitepress'

const W = 640
const H = 340
const short = (s, n = 26) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

// Positions: node 0 in the centre, the rest evenly on an ellipse, starting at
// the top. Labels sit outside the ellipse, anchored away from the centre.
export function layout(count) {
  const cx = W / 2
  const cy = H / 2
  const pts = [{ x: cx, y: cy, anchor: 'middle', dx: 0, dy: -14 }]
  const n = count - 1
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    const side = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end'
    pts.push({
      x: cx + cos * 170,
      y: cy + sin * 125,
      anchor: side,
      dx: side === 'middle' ? 0 : cos > 0 ? 10 : -10,
      dy: side === 'middle' ? (sin < 0 ? -11 : 19) : 4
    })
  }
  return pts
}

function drawGraph(graph) {
  const pts = layout(graph.nodes.length)
  const edge = ([a, b]) =>
    h('line', {
      class: a === 0 || b === 0 ? 'mdbook-graph-edge is-own' : 'mdbook-graph-edge',
      x1: pts[a].x,
      y1: pts[a].y,
      x2: pts[b].x,
      y2: pts[b].y
    })
  const node = (n, i) => {
    const p = pts[i]
    const dot = h('circle', { cx: p.x, cy: p.y, r: i ? 6 : 9 })
    const label = h('text', { x: p.x + p.dx, y: p.y + p.dy, 'text-anchor': p.anchor }, short(n.text))
    const title = h('title', null, n.text)
    const cls = `mdbook-graph-node is-${n.rel}`
    return i
      ? h('a', { class: cls, href: withBase(n.link) }, [title, dot, label])
      : h('g', { class: cls }, [title, dot, label])
  }
  return h(
    'svg',
    { class: 'mdbook-graph-svg', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Pages linked with this page' },
    [...graph.edges.map(edge), ...graph.nodes.map(node)]
  )
}

export default defineComponent({
  name: 'MdbookLinks',
  setup() {
    const { frontmatter } = useData()
    return () => {
      const backlinks = frontmatter.value?.backlinks
      const graph = frontmatter.value?.graph
      const hasBack = Array.isArray(backlinks) && backlinks.length
      const hasGraph = graph && Array.isArray(graph.nodes) && graph.nodes.length > 1
      if (!hasBack && !hasGraph) return null
      return h('aside', { class: 'mdbook-related mdbook-links' }, [
        hasBack ? h('h2', { class: 'mdbook-related-title' }, 'Linked from') : null,
        hasBack
          ? h(
              'ul',
              { class: 'mdbook-related-list' },
              backlinks.map((b) =>
                h('li', { class: 'mdbook-related-item' }, [h('a', { href: withBase(b.link) }, b.text)])
              )
            )
          : null,
        hasGraph
          ? h('details', { class: 'mdbook-graph', open: true }, [
              h('summary', { class: 'mdbook-related-title' }, 'Graph'),
              drawGraph(graph),
              h('p', { class: 'mdbook-graph-legend' }, [
                h('span', { class: 'is-out' }, 'links to'),
                h('span', { class: 'is-in' }, 'linked from'),
                h('span', { class: 'is-both' }, 'both'),
                graph.more ? h('span', null, `+${graph.more} more not shown`) : null
              ])
            ])
          : null
      ])
    }
  }
})
