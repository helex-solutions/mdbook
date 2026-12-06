// grading: quizzes whose answers are checked on the server and recorded per
// reader, and a gradebook for the teachers.
//
//   ```quiz graded title="Week 1 check"
//   ? Which method is idempotent?
//   - POST
//   + PUT
//   ```
//
// It is the `quiz` format with the word `graded`. Unlike a plain quiz, the page
// carries NO answer key: when the site is built the `+` and `-` marks and the
// feedback lines are taken out of the page and kept for the server, in a file
// `mdbook serve` never serves. Check sends the reader's picks; the server
// compares them with the key, records the result under the reader's sign-in
// name, and answers with the score.
//
// So it needs `mdbook serve` with sign-in. On a static host or under
// `mdbook dev` a graded quiz shows its questions and says it cannot be checked
// there. Note that a static host would serve the kept key like any file: build
// a site with graded quizzes only for `mdbook serve`.
//
//   ```grades
//   ```
//
// shows results: to a teacher every reader's score for every graded item, with
// a CSV download; to anyone else their own scores. Put it on any page.
//
// A `questionnaire` block marked `graded` is recorded here too, with its first
// score (the questionnaire plugin does the scoring).
//
// Options (`plugins: { grading: { … } }`):
//   teachers: [teacher]   roles that see everyone's results
//   attempts: 1           how many times a reader may check a quiz; 0 = no limit
//   keep: best            which attempt counts: best | last | first
//   show: questions       after a check, say which questions were right
//                         (`questions`) or only the score (`score`).
//                         Which ANSWER was right is never told.
//   labels: { … }         the texts; see LABELS
//
// With `attempts: 0` and `show: questions` a patient reader can find the key by
// trying. Limit the attempts where the score matters.
import { parseQuiz, keyOf as answerKey, isRight } from '../quiz/quiz.mjs'

export const QUIZ_INFO = /^quiz\b/i
export const GRADED_INFO = /^graded-quiz\b/i
export const GRADES_INFO = /^grades\b/i
// A graded quiz fence that is indented or quoted, which `strip` does not reach.
const NESTED = /^(?: {4,}|\t| {0,3}(?:>|[-*+] |\d+[.)] )[ \t>]*)(```|~~~)\s*quiz\b.*\bgraded\b/im

export const LABELS = {
  check: 'Check',
  result: '{right} of {total} correct',
  incomplete: 'Answer every question first.',
  recorded: 'Recorded.',
  counted: 'Your result: {value} of {max}.',
  attemptsLeft: 'Attempts left: {n}.',
  noAttempts: 'No attempts left.',
  signIn: 'Sign in to answer this quiz.',
  offline: 'This quiz is checked on the course server and cannot be answered here.',
  grades: 'Results',
  myGrades: 'My results',
  none: 'No results yet.',
  reader: 'Reader',
  item: 'Item',
  score: 'Score',
  attempts: 'Attempts',
  date: 'Date',
  csv: 'Download CSV',
  gradesOffline: 'Results are shown on the course server.',
  misplaced: 'A graded quiz must start at the left margin of the page, not inside a list or a quote. It is not shown.'
}

export function labelsOf(options = {}) {
  const given = options.labels && typeof options.labels === 'object' ? options.labels : {}
  const out = { ...LABELS }
  for (const k of Object.keys(LABELS)) if (typeof given[k] === 'string' && given[k].trim()) out[k] = given[k]
  return out
}

export function policyOf(options = {}) {
  const attempts = Number.isInteger(options.attempts) && options.attempts >= 0 ? options.attempts : 1
  const keep = ['best', 'last', 'first'].includes(options.keep) ? options.keep : 'best'
  const show = options.show === 'score' ? 'score' : 'questions'
  return { attempts, keep, show }
}

const rolesOf = (list) => (Array.isArray(list) ? list.map(String) : list ? [String(list)] : [])
export const isTeacher = (options, session) => Boolean(session && rolesOf(options?.teachers).some((r) => (session.roles || []).includes(r)))

export const routeOf = (link) => {
  const r = String(link || '/').replace(/\.html$/i, '').replace(/\/index$/, '/')
  return r.length > 1 ? r.replace(/\/+$/, '') : '/'
}
const linkFromDest = (dest) => '/' + String(dest).replace(/(^|\/)index\.md$/i, '$1').replace(/\.md$/i, '')
export const keyFor = (link, id) => `${routeOf(link)}#${id}`

function attrsOf(info, re) {
  const out = {}
  for (const m of String(info || '').replace(re, '').matchAll(/([A-Za-z][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? true
  }
  return out
}

const slug = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)

// ```quiz … graded fences of a page, outside any other fence.
export function findGraded(text) {
  const lines = text.split('\n')
  const out = []
  let open = null
  lines.forEach((line, i) => {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (!m) return
    if (!open) open = { start: i, mark: m[1][0], size: m[1].length, info: m[2].trim() }
    else if (m[1][0] === open.mark && m[1].length >= open.size && !m[2].trim()) {
      if (QUIZ_INFO.test(open.info) && attrsOf(open.info, QUIZ_INFO).graded === true) {
        out.push({ start: open.start, end: i, info: open.info, body: lines.slice(open.start + 1, i).join('\n') })
      }
      open = null
    }
  })
  return out
}

// Take the key out of every graded quiz of a page. Returns the new text;
// `keep(id, secret)` receives what only the server may know.
export function strip(text, keep, warn = () => {}) {
  const blocks = findGraded(text)
  if (!blocks.length) return text
  const lines = text.split('\n')
  const used = new Set()
  blocks.forEach((b, i) => (b.order = i + 1))
  for (const b of [...blocks].reverse()) {
    const attrs = attrsOf(b.info, QUIZ_INFO)
    const title = typeof attrs.title === 'string' ? attrs.title.trim() : ''
    let quiz
    try {
      quiz = parseQuiz(b.body)
    } catch (e) {
      // Not left as written: a block that failed here must not reach the page with its key.
      warn(`graded quiz ${b.order}: ${e?.message || e}`)
      lines.splice(b.start, b.end - b.start + 1, `> **Graded quiz ${b.order} could not be read.** See the build log.`)
      continue
    }
    b.id = (typeof attrs.id === 'string' && slug(attrs.id)) || slug(title) || `quiz-${b.order}`
    b.quiz = quiz
    b.title = title
  }
  // Ids in page order, so that a repeated title gets its suffix predictably.
  for (const b of blocks) {
    if (!b.quiz) continue
    let id = b.id
    for (let n = 2; used.has(id); n++) id = `${b.id}-${n}`
    used.add(id)
    b.id = id
  }
  for (const b of [...blocks].reverse()) {
    if (!b.quiz) continue
    keep(b.id, { title: b.title || `Quiz ${b.order}`, key: answerKey(b.quiz) })
    const open = { title: b.title, questions: b.quiz.questions.map((q) => ({ text: q.text, multiple: q.multiple, options: q.options.map((o) => o.text) })) }
    const json = JSON.stringify(open)
    const mark = '`'.repeat(Math.max(4, ...[...json.matchAll(/`+/g)].map((m) => m[0].length + 1)))
    lines.splice(b.start, b.end - b.start + 1, `${mark}graded-quiz id="${b.id}"`, json, mark)
  }
  return lines.join('\n')
}

// ------------------------------------------------------------- the records ---

// The attempt that counts.
export function counted(attempts, keep) {
  if (!attempts?.length) return null
  if (keep === 'first') return attempts[0]
  if (keep === 'last') return attempts.at(-1)
  return attempts.reduce((best, a) => (a.value > best.value ? a : best), attempts[0])
}

// Add one attempt to a page's document. Returns { doc, refused } — refused when
// the reader has no attempt left.
export function record(doc, { id, source, title, max, sub, name, value, at, limit = 0, replace = false }) {
  const items = { ...(doc?.items || {}) }
  const item = { source, title, max, results: {}, ...(items[id] || {}) }
  item.title = title ?? item.title
  item.max = max ?? item.max
  const mine = item.results[sub] || { name, attempts: [] }
  if (limit && !replace && mine.attempts.length >= limit) return { doc, refused: true }
  const attempts = replace ? [{ at, value }] : [...mine.attempts, { at, value }]
  item.results = { ...item.results, [sub]: { name, attempts } }
  items[id] = item
  return { doc: { items }, refused: false }
}

const mineOf = (item, sub, policy) => {
  const r = item?.results?.[sub]
  const c = counted(r?.attempts, policy.keep)
  return c ? { value: c.value, max: item.max, at: c.at, attempts: r.attempts.length } : null
}

// A cell a spreadsheet will not run: text that starts like a formula is quoted.
export const csvCell = (v) => {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows, labels = LABELS) {
  const head = [labels.reader, 'page', labels.item, labels.score, 'max', labels.attempts, labels.date]
  return [head, ...rows.map((r) => [r.name, r.page, r.title, r.value, r.max ?? '', r.attempts, r.at])].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

function limiter(max = 30, windowMs = 10 * 60 * 1000) {
  const seen = new Map()
  return (key, now = Date.now()) => {
    const recent = (seen.get(key) || []).filter((x) => now - x < windowMs)
    if (recent.length >= max) return false
    recent.push(now)
    seen.set(key, recent)
    if (seen.size > 5000) for (const [k, v] of seen) if (!v.some((x) => now - x < windowMs)) seen.delete(k)
    return true
  }
}

export default {
  name: 'grading',

  content(text, ctx) {
    if (!/(```|~~~)\s*quiz\b.*\bgraded\b/i.test(text)) return text
    const link = linkFromDest(ctx.page.dest)
    const out = strip(text, (id, secret) => ctx.keep(keyFor(link, id), secret), (m) => ctx.warn(`grading: ${m}`))
    if (findGraded(out).length || NESTED.test(out)) ctx.warn('grading: a graded quiz inside a list or a quote is not shown; start it at the left margin')
    return out
  },

  markdown(md, ctx = {}) {
    const labels = labelsOf(ctx.options || {})
    const esc = md.utils.escapeHtml
    const fence = md.renderer.rules.fence
    md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
      const token = tokens[idx]
      const info = token.info || ''
      if (GRADES_INFO.test(info)) {
        return `<div class="mdbook-grades" v-pre data-labels="${esc(encodeURIComponent(JSON.stringify(labels)))}"><p class="mdbook-grades-note">${esc(labels.gradesOffline)}</p></div>`
      }
      // A graded quiz the build did not take the key out of — one inside a list
      // or a quote, which staging does not reach. It is not drawn at all: left
      // to the quiz plugin or to a code block, it would show its answers.
      if (QUIZ_INFO.test(info) && attrsOf(info, QUIZ_INFO).graded === true) {
        return `<div class="mdbook-graded-broken custom-block danger"><p class="custom-block-title">quiz graded</p><p>${esc(labels.misplaced)}</p></div>`
      }
      if (!GRADED_INFO.test(info)) return fence(tokens, idx, opts, env, self)
      let quiz
      try {
        quiz = JSON.parse(token.content)
      } catch {
        return ''
      }
      const id = String(attrsOf(info, GRADED_INFO).id || '')
      env.mdbookGradedCount = (env.mdbookGradedCount || 0) + 1
      const no = env.mdbookGradedCount
      const inline = (s) => md.renderInline(String(s), { ...env })
      const questions = (quiz.questions || [])
        .map((q, i) => {
          const name = `graded-${no}-q${i + 1}`
          return (
            `<fieldset class="mdbook-graded-question"><legend><span class="mdbook-graded-no">${i + 1}.</span> ${inline(q.text)}</legend>` +
            (q.options || [])
              .map((o, j) => `<div class="mdbook-graded-option"><label><input type="${q.multiple ? 'checkbox' : 'radio'}" name="${name}" value="${j}"><span>${inline(o)}</span></label></div>`)
              .join('') +
            `</fieldset>`
          )
        })
        .join('')
      return (
        `<form class="mdbook-graded" v-pre data-id="${esc(id)}" data-labels="${esc(encodeURIComponent(JSON.stringify(labels)))}">` +
        (quiz.title ? `<p class="mdbook-graded-title">${esc(quiz.title)}</p>` : '') +
        questions +
        `<div class="mdbook-graded-bar"><button type="button" class="mdbook-graded-check" disabled>${esc(labels.check)}</button>` +
        `<span class="mdbook-graded-status" role="status">${esc(labels.offline)}</span></div></form>`
      )
    }
  },

  theme: './theme.mjs',

  serve({ options, store, kept, auth, log, events }) {
    if (!store || !auth) {
      if (Object.keys(kept || {}).length) log('grading: off — it needs sign-in (`auth:`) and a data folder')
      return null
    }
    const policy = policyOf(options)
    const labels = labelsOf(options)
    const allow = limiter()
    const find = (canRead, page, id) => {
      const route = canRead(page)
      const key = route && typeof id === 'string' ? keyFor(route, id) : null
      return key && Object.hasOwn(kept, key) ? { route, id, secret: kept[key] } : null
    }
    // A graded questionnaire: its plugin scored it; the newest response is the one that counts.
    events.on('score', async (s) => {
      if (!s?.sub || typeof s.value !== 'number') return
      await store.update(s.page, (doc) => record(doc, { id: s.id, source: s.source, title: s.title, max: s.max, sub: s.sub, name: s.name, value: s.value, at: s.at, replace: true }).doc)
    })
    // The response was deleted, or removed by age: its score goes with it.
    events.on('score-removed', async (s) => {
      if (!s?.sub) return
      await store.update(s.page, (doc) => {
        const item = doc?.items?.[s.id]
        if (!item?.results?.[s.sub]) return undefined
        const { [s.sub]: gone, ...rest } = item.results
        const items = { ...doc.items, [s.id]: { ...item, results: rest } }
        if (!Object.keys(rest).length) delete items[s.id]
        return Object.keys(items).length ? { items } : null
      })
    })
    const rowsFor = async (canRead, only = null) => {
      const rows = []
      for (const d of await store.entries()) {
        // A teacher of the course is still held to each page's own access.
        if (!canRead(d.key)) continue
        for (const [id, item] of Object.entries(d.value?.items || {})) {
          for (const [sub, r] of Object.entries(item.results || {})) {
            if (only && sub !== only) continue
            const c = counted(r.attempts, policy.keep)
            if (c) rows.push({ page: d.key, id, title: item.title, source: item.source, name: r.name, value: c.value, max: item.max ?? null, attempts: r.attempts.length, at: c.at })
          }
        }
      }
      return rows.sort((a, b) => a.page.localeCompare(b.page) || a.id.localeCompare(b.id) || String(a.name).localeCompare(String(b.name)))
    }
    return async (req, res, { path, url, session, json, readBody, canRead }) => {
      if (path === '/state' && req.method === 'GET') {
        const at = find(canRead, url.searchParams.get('page'), url.searchParams.get('id'))
        if (!at) return json(404, { error: 'no such quiz' })
        const doc = session?.sub ? await store.get(at.route) : null
        const mine = session?.sub ? mineOf(doc?.items?.[at.id], session.sub, policy) : null
        return json(200, {
          signedIn: Boolean(session?.sub),
          total: at.secret.key.length,
          attemptsLeft: policy.attempts ? Math.max(0, policy.attempts - (mine?.attempts || 0)) : null,
          mine
        })
      }
      if (path === '/book' && req.method === 'GET') {
        if (!session?.sub) return json(401, { error: 'sign in to see results' })
        const teacher = isTeacher(options, session)
        return json(200, { teacher, rows: await rowsFor(canRead, teacher ? null : session.sub) })
      }
      if (path === '/book.csv' && req.method === 'GET') {
        if (!isTeacher(options, session)) return json(session ? 403 : 401, { error: 'not a teacher' })
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="results.csv"', 'Cache-Control': 'no-store' })
        return res.end('﻿' + toCsv(await rowsFor(canRead), labels))
      }
      if (path !== '/check' || req.method !== 'POST') return json(404, { error: 'not found' })
      let ask
      try {
        ask = JSON.parse((await readBody(32 * 1024)).toString('utf8'))
      } catch (e) {
        return json(e?.status || 400, { error: e?.status ? e.message : 'invalid JSON' })
      }
      const at = find(canRead, ask?.page, ask?.id)
      if (!at) return json(404, { error: 'no such quiz' })
      if (!session?.sub) return json(401, { error: 'sign in to answer' })
      if (!allow(session.sub)) return json(429, { error: 'too many attempts; try again later' })
      const key = at.secret.key
      const picks = ask.picks
      const fits =
        Array.isArray(picks) &&
        picks.length === key.length &&
        picks.every((p, i) => Array.isArray(p) && p.length > 0 && p.length <= key[i].length && p.every((x) => Number.isInteger(x) && x >= 0 && x < key[i].length))
      if (!fits) return json(400, { error: 'answer every question' })
      const verdicts = key.map((k, i) => isRight(k, picks[i]))
      const right = verdicts.filter(Boolean).length
      let refused = false
      const doc = await store.update(at.route, (stored) => {
        const r = record(stored, { id: at.id, source: 'quiz', title: at.secret.title, max: key.length, sub: session.sub, name: session.name || session.sub, value: right, at: new Date().toISOString(), limit: policy.attempts })
        refused = r.refused
        return r.refused ? undefined : r.doc
      })
      const mine = mineOf(doc?.items?.[at.id], session.sub, policy)
      const attemptsLeft = policy.attempts ? Math.max(0, policy.attempts - (mine?.attempts || 0)) : null
      if (refused) return json(409, { error: 'no attempts left', attemptsLeft: 0, mine })
      return json(200, { right, total: key.length, ...(policy.show === 'questions' ? { questions: verdicts } : {}), attemptsLeft, mine })
    }
  }
}
