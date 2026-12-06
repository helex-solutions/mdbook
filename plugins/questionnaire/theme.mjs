// Browser side of questionnaire: keeps the score, the visible questions and the
// language of each form in step with the answers, and on Submit shows the FHIR
// QuestionnaireResponse. Under `mdbook serve` with sign-in it also sends the
// answers to the server, after telling the reader that it will.
//
// Everything that comes from the server or the reader is written with
// textContent, never as markup.
import './questionnaire.css'
import { check, computeScores, buildResponse, enabledIds, indexItems, pick, CHOICE_TYPES } from './engine.mjs'

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))

function read(root) {
  try {
    return JSON.parse(decodeURIComponent(root.dataset.qn || ''))
  } catch {
    return null
  }
}

// The page as the server knows it: the path without the site's base.
function pageOf(base) {
  const b = base.endsWith('/') ? base : base + '/'
  const p = location.pathname
  return '/' + (p.startsWith(b) ? p.slice(b.length) : p.replace(/^\//, ''))
}

// What the reader has entered: { linkId: value }, a choice as option indexes.
function collect(root, index) {
  const answers = {}
  for (const input of root.querySelectorAll('[data-link]')) {
    const id = input.dataset.link
    const item = index.get(id)
    if (!item) continue
    if (input.type === 'radio' || input.type === 'checkbox') {
      if (!input.checked) continue
      const v = item.type === 'boolean' ? input.value === 'true' : Number(input.value)
      if (item.repeats) (answers[id] ||= []).push(v)
      else answers[id] = v
    } else if (input.value !== '') {
      if (CHOICE_TYPES.has(item.type)) answers[id] = Number(input.value)
      else if (item.type === 'integer' || item.type === 'decimal') answers[id] = Number(input.value)
      else answers[id] = input.value
    }
  }
  return answers
}

// Put stored answers back into the form.
function restore(root, index, answers) {
  for (const input of root.querySelectorAll('[data-link]')) {
    const item = index.get(input.dataset.link)
    const v = answers?.[input.dataset.link]
    if (!item || v === undefined) continue
    if (input.type === 'radio' || input.type === 'checkbox') {
      const mine = item.type === 'boolean' ? input.value === String(v) : (Array.isArray(v) ? v : [v]).includes(Number(input.value))
      input.checked = mine
    } else {
      input.value = String(v)
    }
  }
}

function setup(root, data, base) {
  const { model, labels } = data
  const index = indexItems(model.items)
  const id = root.dataset.id
  const state = { lang: data.shown || model.lang, server: null }
  const say = (text) => pick(text, state.lang, model.lang)
  const form = root.querySelector('.mdbook-qn-form')
  const missingBox = root.querySelector('.mdbook-qn-missing')
  const result = root.querySelector('.mdbook-qn-result')
  const notice = root.querySelector('.mdbook-qn-notice')
  const api = (p) => `${base.replace(/\/$/, '')}/_plugin/questionnaire/${p}`

  function refresh() {
    const answers = collect(root, index)
    const on = enabledIds(model, answers)
    for (const node of root.querySelectorAll('[data-item]')) node.hidden = !on.has(node.dataset.item)
    const results = computeScores(model, answers, on)
    model.scores.forEach((s, i) => {
      const r = results[i]
      const row = root.querySelector(`[data-score="${CSS.escape(s.id)}"]`)
      if (!row) return
      row.querySelector('.mdbook-qn-value').textContent = r.value ?? '—'
      const band = row.querySelector('.mdbook-qn-band')
      band.hidden = !(r.band && r.valid)
      band.textContent = r.band ? say(r.band.code) : ''
      row.querySelector('.mdbook-qn-note').textContent = r.valid
        ? ''
        : !r.computable
          ? labels.notComputable
          : r.answered < r.required || r.value === undefined
            ? fill(labels.incomplete, { answered: r.answered, required: r.required })
            : labels.outOfRange
      row.querySelector('.mdbook-qn-interp').textContent = r.valid && r.band?.interpretation ? say(r.band.interpretation) : ''
    })
    return { answers, on }
  }

  function relabel() {
    for (const node of root.querySelectorAll('[data-t]')) {
      try {
        node.textContent = say(JSON.parse(node.dataset.t))
      } catch {}
    }
    for (const b of root.querySelectorAll('.mdbook-qn-langs button')) b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang))
    refresh()
  }

  function clearMarks() {
    missingBox.hidden = true
    missingBox.replaceChildren()
    for (const n of root.querySelectorAll('.is-missing')) n.classList.remove('is-missing')
    for (const n of root.querySelectorAll('.mdbook-qn-error')) {
      n.hidden = true
      n.textContent = ''
    }
  }

  // Name the questions still to answer, each a jump to its place.
  function showGaps(missing, errors) {
    clearMarks()
    const list = el('ul')
    for (const linkId of missing) {
      const node = root.querySelector(`[data-item="${CSS.escape(linkId)}"]`)
      node?.classList.add('is-missing')
      const li = el('li')
      const a = el('a', null, say(index.get(linkId)?.text) || linkId)
      a.href = '#'
      a.addEventListener('click', (e) => {
        e.preventDefault()
        node?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        node?.querySelector('[data-link]')?.focus({ preventScroll: true })
      })
      li.append(a)
      list.append(li)
    }
    for (const e of errors) {
      const node = root.querySelector(`[data-item="${CSS.escape(e.linkId)}"]`)
      node?.classList.add('is-missing')
      const p = node?.querySelector(':scope > .mdbook-qn-error')
      if (p) {
        p.hidden = false
        p.textContent = e.message
      }
      list.append(el('li', null, `${say(index.get(e.linkId)?.text) || e.linkId}: ${e.message}`))
    }
    missingBox.append(el('strong', null, missing.length ? labels.missing : labels.invalid), list)
    missingBox.hidden = false
  }

  function showResult(response, status) {
    const json = JSON.stringify(response, null, 2)
    const head = el('div', 'mdbook-qn-resulthead')
    const copy = el('button', 'mdbook-qn-small', labels.copy)
    copy.type = 'button'
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(json)
        copy.textContent = labels.copied
        setTimeout(() => (copy.textContent = labels.copy), 2000)
      } catch {}
    })
    const save = el('a', 'mdbook-qn-small is-primary', labels.download)
    save.download = `QuestionnaireResponse-${model.id || id}.json`
    save.href = URL.createObjectURL(new Blob([json + '\n'], { type: 'application/fhir+json' }))
    head.append(el('span', 'mdbook-qn-cardtitle', labels.result), copy, save)
    const pre = el('pre', 'mdbook-qn-json')
    pre.textContent = json
    result.replaceChildren(head, ...(status ? [el('p', `mdbook-qn-status${status.bad ? ' is-bad' : ''}`, status.text)] : []), pre)
    result.hidden = false
    result.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  // What the reader is told before Submit, when the server will keep the answers.
  function showNotice() {
    const s = state.server
    if (!s) return
    const lines = []
    if (!s.signedIn) lines.push(labels.noticeSignIn)
    else {
      lines.push(labels.noticeStored)
      if (s.viewers?.length) lines.push(fill(labels.noticeViewers, { roles: s.viewers.join(', ') }))
      if (s.graded) lines.push(labels.noticeGraded)
      if (s.forward) lines.push(fill(s.forward.identify ? labels.noticeForwardNamed : labels.noticeForward, { target: s.forward.label }))
    }
    const parts = [el('span', null, lines.join(' '))]
    if (s.mine) {
      parts.push(el('span', 'mdbook-qn-mine', ' ' + fill(labels.submitted, { date: new Date(s.mine.at).toLocaleString() })))
      const del = el('button', 'mdbook-qn-link', labels.remove)
      del.type = 'button'
      del.addEventListener('click', async () => {
        const res = await fetch(api('delete'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ page: pageOf(base), id })
        }).catch(() => null)
        if (!res?.ok) return
        state.server = { ...s, mine: null }
        form.reset()
        result.hidden = true
        refresh()
        showNotice()
        notice.append(el('span', 'mdbook-qn-mine', ' ' + labels.removed))
      })
      parts.push(document.createTextNode(' '), del)
    }
    notice.replaceChildren(...parts)
    notice.hidden = false
  }

  async function showResponses() {
    root.querySelector('.mdbook-qn-responses')?.remove()
    const s = state.server
    if (!s || s.count === undefined) return
    const box = el('details', 'mdbook-qn-card mdbook-qn-responses')
    box.append(el('summary', null, `${labels.responses} (${s.count})`))
    box.addEventListener('toggle', async () => {
      if (!box.open || box.dataset.loaded) return
      box.dataset.loaded = '1'
      const q = new URLSearchParams({ page: pageOf(base), id })
      const res = await fetch(`${api('responses')}?${q}`, { headers: { Accept: 'application/json' } }).catch(() => null)
      if (!res?.ok) return
      const { responses = [] } = await res.json()
      const table = el('table')
      const head = el('tr')
      head.append(el('th', null, labels.reader), el('th', null, labels.date), el('th', null, labels.scores), el('th'))
      table.append(head)
      for (const r of responses) {
        const tr = el('tr')
        const link = el('a', null, labels.download)
        link.download = `QuestionnaireResponse-${model.id || id}-${String(r.name).replace(/[^\w.-]+/g, '_')}.json`
        link.href = URL.createObjectURL(new Blob([JSON.stringify(r.response, null, 2) + '\n'], { type: 'application/fhir+json' }))
        tr.append(
          el('td', null, r.name),
          el('td', null, new Date(r.at).toLocaleString()),
          el('td', null, (r.scores || []).map((x) => `${x.value}${x.band ? ` (${x.band})` : ''}`).join(', ')),
          el('td')
        )
        tr.lastChild.append(link)
        table.append(tr)
      }
      box.append(table)
    })
    root.append(box)
  }

  async function submit() {
    const { answers } = refresh()
    const checked = check(model, answers)
    if (checked.missing.length || checked.errors.length) {
      result.hidden = true
      return showGaps(checked.missing, checked.errors)
    }
    clearMarks()
    if (state.server?.signedIn) {
      const res = await fetch(api('submit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ page: pageOf(base), id, lang: state.lang, answers: checked.answers })
      }).catch(() => null)
      const body = res ? await res.json().catch(() => ({})) : {}
      if (res?.status === 400 && (body.missing || body.errors)) return showGaps(body.missing || [], body.errors || [])
      if (!res?.ok) return showResult(buildResponse(model, checked.answers, { lang: state.lang }), { bad: true, text: body.error || 'not stored' })
      const target = state.server.forward?.label
      const text = body.forward === 'ok' ? `${labels.stored} ${fill(labels.forwardOk, { target })}` : body.forward === 'failed' ? fill(labels.forwardFailed, { target }) : labels.stored
      state.server = { ...state.server, mine: { at: body.at, answers: checked.answers }, ...(state.server.count !== undefined && !state.server.mine ? { count: state.server.count + 1 } : {}) }
      showNotice()
      showResponses()
      return showResult(body.response, { bad: body.forward === 'failed', text })
    }
    showResult(buildResponse(model, checked.answers, { lang: state.lang }))
  }

  form.addEventListener('submit', (e) => e.preventDefault())
  form.addEventListener('input', () => {
    result.hidden = true
    clearMarks()
    refresh()
  })
  for (const b of root.querySelectorAll('.mdbook-qn-langs button')) {
    b.addEventListener('click', () => {
      state.lang = b.dataset.lang
      result.hidden = true
      relabel()
    })
  }
  root.querySelector('.mdbook-qn-submit').addEventListener('click', submit)
  refresh()

  // Is there a server keeping answers? A static host answers with a page or a
  // 404, and the form then stays what it is: nothing leaves the browser.
  ;(async () => {
    try {
      const q = new URLSearchParams({ page: pageOf(base), id })
      const res = await fetch(`${api('state')}?${q}`, { headers: { Accept: 'application/json' } })
      if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return
      state.server = await res.json()
      if (state.server.mine?.answers) {
        restore(root, index, state.server.mine.answers)
        refresh()
      }
      showNotice()
      showResponses()
    } catch {}
  })()
}

export default {
  onPage({ base }) {
    document.querySelectorAll('.mdbook-qn:not([data-ready])').forEach((root) => {
      const data = read(root)
      if (!data?.model) return
      root.dataset.ready = ''
      setup(root, data, base || '/')
    })
  }
}
