// Browser side of grading: sends a graded quiz's picks to the server and shows
// what the server answers; fills a ```grades block with results. The page holds
// no answer key, so nothing here can tell right from wrong on its own.
//
// Everything from the server is written with textContent, never as markup.
import './grading.css'

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}
const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
const labelsOf = (node) => {
  try {
    return JSON.parse(decodeURIComponent(node.dataset.labels || ''))
  } catch {
    return {}
  }
}
function pageOf(base) {
  const b = base.endsWith('/') ? base : base + '/'
  const p = location.pathname
  return '/' + (p.startsWith(b) ? p.slice(b.length) : p.replace(/^\//, ''))
}
const getJson = async (url) => {
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!(res.headers.get('content-type') || '').includes('json')) return null
    return { status: res.status, body: await res.json() }
  } catch {
    return null
  }
}

function quiz(form, base) {
  const labels = labelsOf(form)
  const api = (p) => `${base.replace(/\/$/, '')}/_plugin/grading/${p}`
  const id = form.dataset.id
  const button = form.querySelector('.mdbook-graded-check')
  const status = form.querySelector('.mdbook-graded-status')
  const questions = [...form.querySelectorAll('.mdbook-graded-question')]
  const marks = ['is-right', 'is-wrong']
  const clear = () => questions.forEach((q) => q.classList.remove(...marks))

  function show(s, checked) {
    const parts = []
    if (checked) parts.push(fill(labels.result, { right: checked.right, total: checked.total }), labels.recorded)
    if (s.mine && !(checked && s.mine.value === checked.right && s.mine.attempts === 1)) parts.push(fill(labels.counted, { value: s.mine.value, max: s.mine.max }))
    if (s.attemptsLeft != null) parts.push(s.attemptsLeft > 0 ? fill(labels.attemptsLeft, { n: s.attemptsLeft }) : labels.noAttempts)
    status.textContent = parts.join(' ')
    status.classList.remove('is-error')
    const open = s.signedIn !== false && (s.attemptsLeft == null || s.attemptsLeft > 0)
    button.disabled = !open
    form.querySelectorAll('input').forEach((i) => (i.disabled = !open))
  }

  form.addEventListener('submit', (e) => e.preventDefault())
  form.addEventListener('change', clear)
  button.addEventListener('click', async () => {
    clear()
    const picks = questions.map((q) => [...q.querySelectorAll('input')].flatMap((input, i) => (input.checked ? [i] : [])))
    if (picks.some((p) => !p.length)) {
      status.textContent = labels.incomplete
      status.classList.add('is-error')
      return
    }
    button.disabled = true
    let res = null
    try {
      const r = await fetch(api('check'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ page: pageOf(base), id, picks })
      })
      res = { status: r.status, body: await r.json().catch(() => ({})) }
    } catch {}
    if (!res || (res.status !== 200 && res.status !== 409)) {
      button.disabled = false
      status.textContent = res?.body?.error || labels.offline
      status.classList.add('is-error')
      return
    }
    if (res.status === 200 && Array.isArray(res.body.questions)) {
      questions.forEach((q, i) => q.classList.add(res.body.questions[i] ? 'is-right' : 'is-wrong'))
    }
    show({ signedIn: true, ...res.body }, res.status === 200 ? res.body : null)
    document.querySelectorAll('.mdbook-grades').forEach((n) => grades(n, base))
  })

  ;(async () => {
    const q = new URLSearchParams({ page: pageOf(base), id })
    const res = await getJson(`${api('state')}?${q}`)
    // No such route: a static host or the preview. The form stays as built — closed.
    if (!res || res.status !== 200) return
    if (!res.body.signedIn) {
      status.textContent = labels.signIn
      return
    }
    show(res.body, null)
  })()
}

async function grades(box, base) {
  const labels = labelsOf(box)
  const api = (p) => `${base.replace(/\/$/, '')}/_plugin/grading/${p}`
  const res = await getJson(api('book'))
  if (!res || res.status !== 200) return
  const { teacher, rows = [] } = res.body
  const head = el('div', 'mdbook-grades-head')
  head.append(el('strong', null, teacher ? labels.grades : labels.myGrades))
  if (teacher && rows.length) {
    const a = el('a', 'mdbook-grades-csv', labels.csv)
    a.href = api('book.csv')
    a.setAttribute('download', 'results.csv')
    head.append(a)
  }
  if (!rows.length) return box.replaceChildren(head, el('p', 'mdbook-grades-note', labels.none))
  const table = el('table')
  const tr = el('tr')
  for (const h of [...(teacher ? [labels.reader] : []), labels.item, labels.score, labels.attempts, labels.date]) tr.append(el('th', null, h))
  table.append(tr)
  for (const r of rows) {
    const row = el('tr')
    if (teacher) row.append(el('td', null, r.name))
    const item = el('td')
    const link = el('a', null, r.title || r.id)
    link.href = `${base.replace(/\/$/, '')}${r.page}`
    item.append(link)
    row.append(item, el('td', null, r.max != null ? `${r.value} / ${r.max}` : String(r.value)), el('td', null, String(r.attempts)), el('td', null, new Date(r.at).toLocaleString()))
    table.append(row)
  }
  box.replaceChildren(head, table)
}

export default {
  onPage({ base }) {
    document.querySelectorAll('form.mdbook-graded:not([data-ready])').forEach((form) => {
      form.dataset.ready = ''
      quiz(form, base || '/')
    })
    document.querySelectorAll('.mdbook-grades:not([data-ready])').forEach((box) => {
      box.dataset.ready = ''
      grades(box, base || '/')
    })
  }
}
