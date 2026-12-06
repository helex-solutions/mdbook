// questionnaire: a FHIR Questionnaire as a form on the page.
//
//   ```questionnaire src="phq-9.json"
//   scores:
//     phq-9-total:
//       bands:
//         - { low: 0, high: 4, code: minimal, interpretation: Few or no symptoms. }
//         - { low: 5, high: 9, code: mild }
//   ```
//
// `src` names a Questionnaire (JSON, R4 or R5) beside the page; without `src`
// the block's own content is the Questionnaire. The form, its instructions and
// its score panel are written as ordinary HTML when the site is built. In the
// browser the score follows the answers, questions appear and disappear by
// their enableWhen rules, the texts switch between the languages the
// Questionnaire carries, and Submit produces a FHIR QuestionnaireResponse to
// copy or download.
//
// The block's content (with `src`) is YAML for what FHIR has no place for: per
// score, `min`, `max` and `bands` — each band `low`, `high`, a `code` shown as
// its label and an `interpretation`, either of them a text or { lang: text }.
// The same may live in a file beside the Questionnaire, `phq-9.scores.yml`.
//
// On a static host nothing leaves the browser. Under `mdbook serve` with
// sign-in the answers are also STORED on the server, per reader, and the form
// says so before Submit:
//   - one response per reader per questionnaire; submitting again replaces it;
//   - the reader may delete their own; `retentionDays` removes old ones;
//   - roles under `viewers` read every response of a questionnaire;
//   - the server works the score out again from the answers — a score or a
//     response the browser sends is never trusted.
//
// Options (`plugins: { questionnaire: { … } }`):
//   store: false            never store, even under `mdbook serve`
//   viewers: [teacher]      roles that read all responses
//   retentionDays: 400      remove a response this long after it was given
//   fhir:                   also send each response to a FHIR server
//     url: https://fhir.example.org/fhir
//     tokenEnv: FHIR_TOKEN  name of the environment variable holding a bearer token
//     identify: true        put the reader's name into what is sent (default: no)
//     label: the course's FHIR server      how the form names it
//   labels: { … }           the texts; see LABELS
//
// A block marked `graded` reports its first score to the `grading` plugin.
import yaml from 'js-yaml'
import { toModel, pick, check, computeScores, buildResponse, CHOICE_TYPES } from './engine.mjs'

export { toModel, check, computeScores, buildResponse }

export const INFO = /^questionnaire\b/i

export const LABELS = {
  scores: 'Scores',
  submit: 'Submit',
  hint: 'Creates the FHIR QuestionnaireResponse for these answers below.',
  missing: 'Please answer these questions first',
  invalid: 'Please correct these answers',
  result: 'Your answers as a FHIR QuestionnaireResponse',
  copy: 'Copy',
  copied: 'Copied',
  download: 'Download',
  incomplete: '{answered} of {required} items answered',
  notComputable: 'Not computable here',
  outOfRange: 'Outside the declared range',
  yes: 'Yes',
  no: 'No',
  choose: 'Choose…',
  language: 'Language',
  unsupported: 'This kind of question is not supported here.',
  noticeStored: 'Your answers will be stored on this site under your name.',
  noticeViewers: 'They can be read by: {roles}.',
  noticeForward: 'A copy is sent to {target}.',
  noticeForwardNamed: 'A copy with your name is sent to {target}.',
  noticeGraded: 'Your score is added to the course results.',
  noticeSignIn: 'You are not signed in: nothing is stored, and your answers stay in this browser.',
  submitted: 'You submitted this on {date}. Submitting again replaces it.',
  stored: 'Stored.',
  forwardOk: 'Sent to {target}.',
  forwardFailed: 'Stored here, but it could not be sent to {target}.',
  remove: 'Delete my answers',
  removed: 'Your stored answers were deleted.',
  responses: 'Responses',
  reader: 'Reader',
  date: 'Date'
}

export function labelsOf(options = {}) {
  const given = options.labels && typeof options.labels === 'object' ? options.labels : {}
  const out = { ...LABELS }
  for (const k of Object.keys(LABELS)) if (typeof given[k] === 'string' && given[k].trim()) out[k] = given[k]
  return out
}

export function attrsOf(info) {
  const out = {}
  const rest = String(info || '').replace(INFO, '')
  for (const m of rest.matchAll(/([A-Za-z][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? true
  }
  return out
}

// The page as the server knows it: '/guide/' and '/guide' are one page.
export const routeOf = (link) => {
  const r = String(link || '/').replace(/\.html$/i, '').replace(/\/index$/, '/')
  return r.length > 1 ? r.replace(/\/+$/, '') : '/'
}
export const keyOf = (link, id) => `${routeOf(link)}#${id}`

const idOf = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)

// ```questionnaire fences of a page, outside any other fence:
// [{ start, end, info, body }] by line number.
export function findFences(text) {
  const lines = text.split('\n')
  const out = []
  let open = null
  lines.forEach((line, i) => {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (!m) return
    if (!open) {
      open = { start: i, mark: m[1][0], size: m[1].length, info: m[2].trim() }
    } else if (m[1][0] === open.mark && m[1].length >= open.size && !m[2].trim()) {
      if (INFO.test(open.info)) out.push({ start: open.start, end: i, info: open.info, body: lines.slice(open.start + 1, i).join('\n') })
      open = null
    }
  })
  return out
}

function readYaml(text, what) {
  if (!String(text || '').trim()) return {}
  const data = yaml.load(text)
  if (data == null) return {}
  if (typeof data !== 'object' || Array.isArray(data)) throw new Error(`${what}: expected a section with \`scores:\``)
  return data
}

// One block -> { model, id, graded }. Throws on a block that cannot be drawn.
export function resolveBlock(info, body, { readFile = null, warn = () => {} } = {}) {
  const attrs = attrsOf(info)
  let q
  let extra = {}
  if (typeof attrs.src === 'string') {
    if (!readFile) throw new Error('`src` needs the site build')
    q = JSON.parse(readFile(attrs.src))
    const beside = attrs.src.replace(/\.json$/i, '') + '.scores.yml'
    try {
      extra = readYaml(readFile(beside), beside)
    } catch (e) {
      if (e?.code !== 'ENOENT') throw e
    }
    const own = readYaml(body, 'the block')
    if (Object.keys(own).length) extra = { ...extra, ...own }
  } else {
    if (!String(body).trim()) throw new Error('give the Questionnaire as `src="file.json"` or as the content of the block')
    q = JSON.parse(body)
  }
  // Already a model (the build wrote it): take it as it is.
  const model = q && q.resourceType !== 'Questionnaire' && Array.isArray(q.items) && Array.isArray(q.scores) ? q : toModel(q, extra, warn)
  return { model, id: idOf(attrs.id) || idOf(model.id) || '', graded: attrs.graded === true || attrs.graded === 'true', lang: typeof attrs.lang === 'string' ? attrs.lang : '' }
}

// ----------------------------------------------------------------- HTML ---

export function render(model, { no = 1, id = '', lang = '', labels = LABELS, graded = false, esc }) {
  const shown = model.langs.includes(String(lang).toLowerCase().split('-')[0]) ? String(lang).toLowerCase().split('-')[0] : model.lang
  // A text, with its translations beside it when it has any.
  const t = (text, tag = 'span', cls = '') => {
    const multi = text && typeof text === 'object'
    return `<${tag}${cls ? ` class="${cls}"` : ''}${multi ? ` data-t="${esc(JSON.stringify(text))}"` : ''}>${esc(pick(text, shown, model.lang))}</${tag}>`
  }
  const name = (linkId) => esc(`qn-${no}-${linkId}`)
  const control = (it) => {
    const link = `data-link="${esc(it.linkId)}"`
    if (it.unsupported) return `<p class="mdbook-qn-unsupported">${esc(labels.unsupported)}</p>`
    if (CHOICE_TYPES.has(it.type)) {
      if (it.control === 'drop-down' && !it.repeats) {
        return (
          `<select class="mdbook-qn-input" ${link} name="${name(it.linkId)}"><option value="">${esc(labels.choose)}</option>` +
          it.options.map((o, i) => `<option value="${i}"${typeof o.label === 'object' ? ` data-t="${esc(JSON.stringify(o.label))}"` : ''}>${esc(pick(o.label, shown, model.lang))}</option>`).join('') +
          `</select>`
        )
      }
      const type = it.repeats ? 'checkbox' : 'radio'
      return (
        `<div class="mdbook-qn-options" role="${it.repeats ? 'group' : 'radiogroup'}">` +
        it.options.map((o, i) => `<label class="mdbook-qn-option"><input type="${type}" ${link} name="${name(it.linkId)}" value="${i}">${t(o.label)}</label>`).join('') +
        `</div>`
      )
    }
    if (it.type === 'boolean') {
      return (
        `<div class="mdbook-qn-options" role="radiogroup">` +
        [['true', labels.yes], ['false', labels.no]].map(([v, l]) => `<label class="mdbook-qn-option"><input type="radio" ${link} name="${name(it.linkId)}" value="${v}"><span>${esc(l)}</span></label>`).join('') +
        `</div>`
      )
    }
    if (it.type === 'text') return `<textarea class="mdbook-qn-input" rows="3" ${link} name="${name(it.linkId)}"${it.maxLength ? ` maxlength="${it.maxLength}"` : ''}></textarea>`
    const types = { integer: 'number', decimal: 'number', date: 'date', dateTime: 'datetime-local', time: 'time', url: 'url' }
    const more =
      (it.type === 'integer' ? ' step="1"' : it.type === 'decimal' ? ' step="any"' : '') +
      (it.min !== undefined ? ` min="${it.min}"` : '') +
      (it.max !== undefined ? ` max="${it.max}"` : '') +
      (it.maxLength ? ` maxlength="${it.maxLength}"` : '')
    return `<input class="mdbook-qn-input" type="${types[it.type] || 'text'}" ${link} name="${name(it.linkId)}"${more}>`
  }
  const items = (list) =>
    (list || [])
      .map((it) => {
        const at = `data-item="${esc(it.linkId)}"`
        if (it.type === 'display') return `<div class="mdbook-qn-info" ${at}>${t(it.text)}</div>`
        if (it.type === 'group') return `<fieldset class="mdbook-qn-group" ${at}><legend>${t(it.text)}</legend>${items(it.items)}</fieldset>`
        return (
          `<div class="mdbook-qn-item" ${at}>` +
          `<div class="mdbook-qn-label">${t(it.text)}${it.required ? ' <span class="mdbook-qn-required" aria-hidden="true">*</span>' : ''}</div>` +
          control(it) +
          `<p class="mdbook-qn-error" hidden></p>` +
          (it.items?.length ? `<div class="mdbook-qn-sub">${items(it.items)}</div>` : '') +
          `</div>`
        )
      })
      .join('')
  const langs =
    model.langs.length > 1
      ? `<div class="mdbook-qn-langs" role="group" aria-label="${esc(labels.language)}">` +
        model.langs.map((l) => `<button type="button" data-lang="${esc(l)}" aria-pressed="${l === shown}">${esc(l.toUpperCase())}</button>`).join('') +
        `</div>`
      : ''
  const range = (s) => (s.min !== undefined || s.max !== undefined ? ` (${s.min ?? '…'}–${s.max ?? '…'})` : '')
  const scores = model.scores.length
    ? `<div class="mdbook-qn-card mdbook-qn-scores"><div class="mdbook-qn-cardtitle">${esc(labels.scores)}</div>` +
      model.scores
        .map(
          (s) =>
            `<div class="mdbook-qn-score" data-score="${esc(s.id)}">${t(s.title, 'strong')} <span class="mdbook-qn-value">—</span>` +
            `<span class="mdbook-qn-range">${esc(range(s))}</span> <span class="mdbook-qn-band" hidden></span>` +
            `<span class="mdbook-qn-note"></span><div class="mdbook-qn-interp"></div></div>`
        )
        .join('') +
      `</div>`
    : ''
  const data = { model, labels, shown, ...(graded ? { graded: true } : {}) }
  return (
    `<div class="mdbook-qn" v-pre data-id="${esc(id)}" data-qn="${esc(encodeURIComponent(JSON.stringify(data)))}">` +
    `<div class="mdbook-qn-card"><div class="mdbook-qn-head">${t(model.title, 'span', 'mdbook-qn-title')}${langs}</div>` +
    (model.canonical ? `<p class="mdbook-qn-canonical">FHIR canonical: <code>${esc(model.canonical)}</code></p>` : '') +
    `<form class="mdbook-qn-form" novalidate>${items(model.items)}</form>` +
    (model.copyright ? `<p class="mdbook-qn-copyright">${esc(model.copyright)}</p>` : '') +
    `</div>` +
    scores +
    `<div class="mdbook-qn-card mdbook-qn-actions"><p class="mdbook-qn-notice" hidden></p>` +
    `<button type="button" class="mdbook-qn-submit">${esc(labels.submit)}</button>` +
    `<p class="mdbook-qn-hint">${esc(labels.hint)}</p><div class="mdbook-qn-missing" role="alert" hidden></div></div>` +
    `<div class="mdbook-qn-card mdbook-qn-result" hidden></div>` +
    `</div>`
  )
}

// --------------------------------------------------------------- server ---

const rolesOf = (list) => (Array.isArray(list) ? list.map(String) : list ? [String(list)] : [])
export const isViewer = (options, session) => Boolean(session && rolesOf(options?.viewers).some((r) => (session.roles || []).includes(r)))

export function fhirOf(options = {}, env = process.env) {
  const f = options.fhir
  if (!f || typeof f !== 'object' || typeof f.url !== 'string') return null
  let url
  try {
    url = new URL(f.url)
  } catch {
    throw new Error(`questionnaire: fhir.url "${f.url}" is not a URL`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('questionnaire: fhir.url must be http or https')
  return {
    url: f.url.replace(/\/+$/, ''),
    token: typeof f.tokenEnv === 'string' && env[f.tokenEnv] ? env[f.tokenEnv] : null,
    identify: f.identify === true,
    label: typeof f.label === 'string' && f.label.trim() ? f.label.trim() : url.host
  }
}

// Send one response; what happened, never the other server's own words.
export async function forward(fhir, response, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const at = new Date().toISOString()
  try {
    const res = await fetchImpl(`${fhir.url}/QuestionnaireResponse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json', ...(fhir.token ? { Authorization: `Bearer ${fhir.token}` } : {}) },
      body: JSON.stringify(response),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    })
    await res.arrayBuffer().catch(() => {})
    return { status: res.ok ? 'ok' : 'failed', code: res.status, at }
  } catch (e) {
    return { status: 'failed', code: 0, at, reason: e?.name === 'TimeoutError' ? 'timeout' : 'unreachable' }
  }
}

const DAY = 24 * 60 * 60 * 1000
export function prune(doc, days, now = Date.now()) {
  if (!doc || !days) return doc
  const kept = Object.entries(doc.responses || {}).filter(([, r]) => now - Date.parse(r.at) < days * DAY)
  return kept.length === Object.keys(doc.responses || {}).length ? doc : kept.length ? { ...doc, responses: Object.fromEntries(kept) } : null
}

const summary = (model, results) =>
  results.filter((r) => r.valid).map((r) => ({ id: r.id, value: r.value, ...(r.band ? { band: pick(r.band.code, model.lang, model.lang) } : {}), ...(r.max !== undefined ? { max: r.max } : {}) }))

function limiter(max = 20, windowMs = 10 * 60 * 1000) {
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
  name: 'questionnaire',

  // Staging: read each block's Questionnaire, keep its model for the server,
  // and leave the model in the block for the page.
  content(text, ctx) {
    if (!/^ {0,3}(```|~~~)\s*questionnaire\b/im.test(text)) return text
    const lines = text.split('\n')
    const used = new Set()
    const blocks = findFences(text)
    for (const f of [...blocks].reverse()) {
      const order = blocks.indexOf(f) + 1
      try {
        const b = resolveBlock(f.info, f.body, { readFile: ctx.readFile, warn: (m) => ctx.warn(`questionnaire: ${m}`) })
        let id = b.id || `q${order}`
        while (used.has(id)) id += '-2'
        used.add(id)
        if (b.graded) {
          const first = b.model.scores[0]
          if (!first) ctx.warn('questionnaire: marked graded, but it has no score; nothing reaches the results')
          else if (first.max === undefined) ctx.warn(`questionnaire: marked graded, but its score "${first.id}" has no maximum; the results show the value alone. Set max in the scores file`)
        }
        ctx.keep(keyOf(linkFromDest(ctx.page.dest), id), { model: b.model, ...(b.graded ? { graded: true } : {}) })
        const json = JSON.stringify(b.model)
        const mark = '`'.repeat(Math.max(4, ...[...json.matchAll(/`+/g)].map((m) => m[0].length + 1)))
        const info = `questionnaire id="${id}"${b.lang || ctx.page.lang ? ` lang="${b.lang || ctx.page.lang}"` : ''}${b.graded ? ' graded' : ''}`
        lines.splice(f.start, f.end - f.start + 1, `${mark}${info}`, json, mark)
      } catch (e) {
        ctx.warn(`questionnaire: ${e?.code === 'ENOENT' ? `file not found: ${attrsOf(f.info).src}` : e?.message || e}`)
      }
    }
    return lines.join('\n')
  },

  markdown(md, ctx = {}) {
    const labels = labelsOf(ctx.options || {})
    const esc = md.utils.escapeHtml
    const fence = md.renderer.rules.fence
    md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
      const token = tokens[idx]
      if (!INFO.test(token.info || '')) return fence(tokens, idx, opts, env, self)
      env.mdbookQnCount = (env.mdbookQnCount || 0) + 1
      const no = env.mdbookQnCount
      try {
        const b = resolveBlock(token.info, token.content)
        return render(b.model, { no, id: b.id || `q${no}`, lang: b.lang, labels, graded: b.graded, esc })
      } catch (e) {
        return `<div class="mdbook-qn-broken custom-block danger"><p class="custom-block-title">questionnaire</p><p>${esc(String(e?.message || e))}</p></div>`
      }
    }
  },

  theme: './theme.mjs',

  serve({ options, store, kept, auth, log, events }) {
    if (!store || !auth || options.store === false) return null
    const fhir = fhirOf(options)
    const days = Number(options.retentionDays) > 0 ? Number(options.retentionDays) : 0
    const viewers = rolesOf(options.viewers)
    const allow = limiter()
    if (fhir) log(`questionnaire: responses are also sent to ${fhir.url}${fhir.identify ? ' with the reader\'s name' : ' without names'}`)
    const find = (canRead, page, id) => {
      const route = canRead(page)
      const key = route && typeof id === 'string' ? keyOf(route, id) : null
      const entry = key && Object.hasOwn(kept, key) ? kept[key] : null
      return entry ? { key, route, entry } : null
    }
    // A graded block's score is in the gradebook; when the response goes, so does it.
    const forget = async (key, subs) => {
      if (!kept[key]?.graded) return
      const cut = key.lastIndexOf('#')
      for (const sub of subs) await events.emit('score-removed', { source: 'questionnaire', page: key.slice(0, cut), id: key.slice(cut + 1), sub })
    }
    const fresh = async (key) => {
      const doc = await store.get(key)
      const next = prune(doc, days)
      if (next !== doc) {
        await store.update(key, (d) => prune(d, days) ?? null)
        await forget(key, Object.keys(doc?.responses || {}).filter((sub) => !next?.responses?.[sub]))
      }
      return next
    }
    const withSubject = (r) => ({ ...r.response, subject: { display: r.name } })
    return async (req, res, { path, url, session, json, readBody, canRead }) => {
      if (path === '/state' && req.method === 'GET') {
        const at = find(canRead, url.searchParams.get('page'), url.searchParams.get('id'))
        if (!at) return json(404, { error: 'no such questionnaire' })
        const doc = await fresh(at.key)
        const mine = session?.sub ? doc?.responses?.[session.sub] : null
        const viewer = isViewer(options, session)
        return json(200, {
          signedIn: Boolean(session?.sub),
          viewers,
          forward: fhir ? { label: fhir.label, identify: fhir.identify } : null,
          ...(at.entry.graded ? { graded: true } : {}),
          mine: mine ? { at: mine.at, lang: mine.lang, answers: mine.answers, forward: mine.forward?.status || null } : null,
          ...(viewer ? { count: Object.keys(doc?.responses || {}).length } : {})
        })
      }
      if (path === '/responses' && req.method === 'GET') {
        if (!isViewer(options, session)) return json(session ? 403 : 401, { error: 'not a viewer' })
        const at = find(canRead, url.searchParams.get('page'), url.searchParams.get('id'))
        if (!at) return json(404, { error: 'no such questionnaire' })
        const doc = await fresh(at.key)
        const rows = Object.values(doc?.responses || {})
          .sort((a, b) => String(b.at).localeCompare(String(a.at)))
          .map((r) => ({ name: r.name, at: r.at, lang: r.lang, scores: r.scores, forward: r.forward?.status || null, response: withSubject(r) }))
        return json(200, { responses: rows })
      }
      if (req.method !== 'POST' || (path !== '/submit' && path !== '/delete')) return json(404, { error: 'not found' })
      let ask
      try {
        ask = JSON.parse((await readBody(256 * 1024)).toString('utf8'))
      } catch (e) {
        return json(e?.status || 400, { error: e?.status ? e.message : 'invalid JSON' })
      }
      const at = find(canRead, ask?.page, ask?.id)
      if (!at) return json(404, { error: 'no such questionnaire' })
      if (!session?.sub) return json(401, { error: 'sign in to have your answers stored' })
      if (path === '/delete') {
        await store.update(at.key, (doc) => {
          if (!doc?.responses?.[session.sub]) return undefined
          const { [session.sub]: gone, ...rest } = doc.responses
          return Object.keys(rest).length ? { ...doc, responses: rest } : null
        })
        await forget(at.key, [session.sub])
        return json(200, { deleted: true })
      }
      if (!allow(session.sub)) return json(429, { error: 'too many submissions; try again later' })
      const model = at.entry.model
      const checked = check(model, ask.answers)
      if (checked.errors.length || checked.missing.length) return json(400, { error: 'incomplete', missing: checked.missing, errors: checked.errors })
      const lang = model.langs.includes(ask.lang) ? ask.lang : model.lang
      const response = buildResponse(model, checked.answers, { lang })
      const scores = summary(model, computeScores(model, checked.answers, checked.on))
      const name = session.name || session.sub
      const record = { name, at: new Date().toISOString(), lang, answers: checked.answers, response, scores, forward: fhir ? { status: 'pending' } : null }
      await store.update(at.key, (doc) => ({ responses: { ...(doc?.responses || {}), [session.sub]: record } }))
      // Stored first; the copy for the other server goes out after, and what
      // became of it is written beside the stored response.
      let sent = null
      if (fhir) {
        sent = await forward(fhir, fhir.identify ? withSubject(record) : response)
        if (sent.status !== 'ok') log(`questionnaire: sending to ${fhir.url} failed (${sent.code || sent.reason})`)
        await store.update(at.key, (doc) => {
          const mine = doc?.responses?.[session.sub]
          return mine && mine.at === record.at ? { ...doc, responses: { ...doc.responses, [session.sub]: { ...mine, forward: sent } } } : undefined
        })
      }
      // The questionnaire's first score, and only when it is valid: never
      // another score standing in for it.
      const first = at.entry.graded ? scores.find((r) => r.id === model.scores[0]?.id) : null
      if (first) {
        await events.emit('score', {
          source: 'questionnaire',
          page: at.route,
          id: ask.id,
          title: pick(model.title, model.lang, model.lang),
          sub: session.sub,
          name,
          value: first.value,
          max: first.max ?? null,
          at: record.at
        })
      }
      return json(200, { stored: true, at: record.at, response, scores, forward: sent ? sent.status : null })
    }
  }
}

const linkFromDest = (dest) => '/' + String(dest).replace(/(^|\/)index\.md$/i, '$1').replace(/\.md$/i, '')
