// The questionnaire engine: a FHIR Questionnaire as a small model, and what can
// be worked out from a set of answers — which items show, the scores, what is
// still missing, and the QuestionnaireResponse. Shared by the build
// (index.mjs), the browser (theme.mjs) and the server, so all three agree.
//
// It reads R4 and R5. What it covers:
//   items       display, group, choice / coding / open-choice (answerOption),
//               boolean, string, text, integer, decimal, date, dateTime, time, url
//   enableWhen  exists = != > < >= <=, with enableBehavior all | any
//   scores      a read-only integer or decimal item whose calculatedExpression
//               sums the weights of listed items, optionally times a constant
//   languages   the `translation` extension beside any text
// What it does not: answerValueSet, repeating groups, quantity, reference,
// attachment, and expressions of any other shape. Such an item is reported
// when the site is built and shown as not supported.
//
// An answer is kept per linkId: for a choice the INDEX of the option (a list of
// indexes when the item repeats), otherwise true/false, a number or a string.

const ITEM_WEIGHT = 'http://hl7.org/fhir/StructureDefinition/itemWeight'
const ORDINAL_VALUE = 'http://hl7.org/fhir/StructureDefinition/ordinalValue'
const ITEM_CONTROL = 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl'
const CALCULATED = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression'
const TRANSLATION = 'http://hl7.org/fhir/StructureDefinition/translation'
const MIN_VALUE = 'http://hl7.org/fhir/StructureDefinition/minValue'
const MAX_VALUE = 'http://hl7.org/fhir/StructureDefinition/maxValue'

export const CHOICE_TYPES = new Set(['choice', 'coding', 'open-choice'])
const TEXT_TYPES = new Set(['string', 'text', 'url'])
const NUMBER_TYPES = new Set(['integer', 'decimal'])
const DATE_TYPES = { date: /^\d{4}-\d{2}-\d{2}$/, dateTime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, time: /^\d{2}:\d{2}(:\d{2})?$/ }
export const SUPPORTED = new Set(['display', 'group', ...CHOICE_TYPES, 'boolean', ...TEXT_TYPES, ...NUMBER_TYPES, ...Object.keys(DATE_TYPES)])

export const TEXT_MAX = 4000

const ext = (list, url) => (Array.isArray(list) ? list.find((x) => x?.url === url) : undefined)
const short = (lang) => String(lang || '').toLowerCase().split('-')[0]

// A text with its translations: a plain string, or { lang: text } with the
// base text under the questionnaire's own language.
function localized(base, element, baseLang, langs) {
  const out = {}
  for (const t of element?.extension || []) {
    if (t?.url !== TRANSLATION) continue
    const lang = short(ext(t.extension, 'lang')?.valueCode)
    const content = ext(t.extension, 'content')?.valueString ?? ext(t.extension, 'content')?.valueMarkdown
    if (lang && typeof content === 'string' && content) {
      out[lang] = content
      langs.add(lang)
    }
  }
  if (!Object.keys(out).length) return base == null ? '' : String(base)
  if (base != null) out[baseLang] = String(base)
  return out
}

// A text in one language, falling back to the base language, then to any.
export function pick(text, lang, baseLang = 'en') {
  if (text == null) return ''
  if (typeof text === 'string') return text
  return text[short(lang)] || text[baseLang] || Object.values(text).find(Boolean) || ''
}

const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

// `%resource.item.where(linkId in ('a' | 'b')).answer.value.weight().sum()`,
// R4's `ordinal()` in place of `weight()`, optionally `( … ) * 4`.
export function parseWeightSum(expression) {
  const m =
    /^\s*\(?\s*%resource\.item\.where\(linkId in \(([^)]*)\)\)\.answer\.value\.(?:weight|ordinal)\(\)\.sum\(\)\s*\)?\s*(?:\*\s*(\d+(?:\.\d+)?))?\s*$/.exec(
      String(expression || '')
    )
  if (!m) return null
  const linkIds = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
  return linkIds.length ? { linkIds, factor: m[2] ? Number(m[2]) : 1 } : null
}

const stripRange = (t) => String(t).replace(/\s*\([^)]*\d[^)]*\)\s*$/, '')
const mapText = (t, fn) => (typeof t === 'string' ? fn(t) : Object.fromEntries(Object.entries(t).map(([k, v]) => [k, fn(v)])))

function enableWhenOf(it) {
  return (Array.isArray(it.enableWhen) ? it.enableWhen : [])
    .filter((r) => r && typeof r.question === 'string')
    .map((r) => {
      const c = r.answerCoding
      const answer =
        r.answerBoolean ?? r.answerInteger ?? r.answerDecimal ?? r.answerString ?? r.answerDate ?? r.answerDateTime ?? r.answerTime ?? (c ? c.code : undefined)
      return { question: r.question, operator: r.operator || '=', ...(answer === undefined ? {} : { answer }), ...(c?.system ? { system: c.system } : {}) }
    })
}

// A FHIR Questionnaire -> the model. `extra.scores[id]` adds what FHIR has no
// place for: { min, max, bands: [{ low, high, code, interpretation }] }, where
// `code` (the band's label) and `interpretation` are a text or { lang: text }.
export function toModel(q, extra = {}, warn = () => {}) {
  if (!q || q.resourceType !== 'Questionnaire') throw new Error('not a FHIR Questionnaire (resourceType is missing or different)')
  const baseLang = short(q.language) || 'en'
  const langs = new Set([baseLang])
  const scores = []
  const seen = new Set()
  const meta = extra.scores && typeof extra.scores === 'object' ? extra.scores : {}

  const mapItems = (src, depth) =>
    (Array.isArray(src) ? src : []).flatMap((it) => {
      if (!it || typeof it.linkId !== 'string' || !it.linkId) {
        warn('an item without a linkId was left out')
        return []
      }
      if (seen.has(it.linkId)) {
        warn(`linkId "${it.linkId}" is used twice; the second item was left out`)
        return []
      }
      seen.add(it.linkId)
      const text = localized(it.text, it._text, baseLang, langs)
      const expression = ext(it.extension, CALCULATED)?.valueExpression?.expression
      if (expression && it.readOnly === true && NUMBER_TYPES.has(it.type)) {
        const sum = parseWeightSum(expression)
        if (!sum) warn(`score "${it.linkId}": its expression is not a sum of answer weights and cannot be computed here`)
        scores.push({
          id: it.linkId,
          type: it.type,
          title: mapText(text, stripRange),
          ...(sum ? { linkIds: sum.linkIds, factor: sum.factor } : {}),
          ...(Array.isArray(it.code) && it.code.length ? { code: it.code.filter((c) => c?.code).map(({ system, code, display }) => ({ system, code, display })) } : {})
        })
        return []
      }
      const node = { linkId: it.linkId, type: it.type, text }
      if (!SUPPORTED.has(it.type)) {
        warn(`item "${it.linkId}": type "${it.type}" is not supported and is shown as such`)
        node.unsupported = true
      }
      if (it.required === true) node.required = true
      if (it.repeats === true) {
        if (CHOICE_TYPES.has(it.type)) node.repeats = true
        else warn(`item "${it.linkId}": only a choice may repeat; it is shown once`)
      }
      if (it.readOnly === true) node.readOnly = true
      const control = ext(it.extension, ITEM_CONTROL)?.valueCodeableConcept?.coding?.[0]?.code
      if (control) node.control = control
      const ew = enableWhenOf(it)
      if (ew.length) {
        node.enableWhen = ew
        if (it.enableBehavior === 'any') node.enableBehavior = 'any'
      }
      if (typeof it.maxLength === 'number') node.maxLength = it.maxLength
      const min = ext(it.extension, MIN_VALUE)
      const max = ext(it.extension, MAX_VALUE)
      if (min) node.min = number(min.valueInteger ?? min.valueDecimal)
      if (max) node.max = number(max.valueInteger ?? max.valueDecimal)
      if (CHOICE_TYPES.has(it.type)) {
        if (it.answerValueSet && !it.answerOption?.length) {
          warn(`item "${it.linkId}": answers come from a value set, which is not supported; list them as answerOption`)
          node.unsupported = true
        }
        node.options = (it.answerOption || []).flatMap((o) => {
          const w = ext(o.extension, ITEM_WEIGHT) ?? ext(o.extension, ORDINAL_VALUE) ?? ext(o.valueCoding?.extension, ITEM_WEIGHT) ?? ext(o.valueCoding?.extension, ORDINAL_VALUE)
          const weight = number(w?.valueDecimal ?? w?.valueInteger)
          const withWeight = weight === undefined ? {} : { weight }
          if (o.valueCoding) {
            const c = o.valueCoding
            return [{ kind: 'coding', code: c.code ?? '', ...(c.system ? { system: c.system } : {}), label: localized(c.display ?? c.code, c._display, baseLang, langs), ...withWeight }]
          }
          if (o.valueString !== undefined) return [{ kind: 'string', value: String(o.valueString), label: localized(o.valueString, o._valueString, baseLang, langs), ...withWeight }]
          if (o.valueInteger !== undefined) return [{ kind: 'integer', value: o.valueInteger, label: String(o.valueInteger), ...withWeight }]
          return []
        })
        if (!node.options.length && !node.unsupported) {
          warn(`item "${it.linkId}": a choice without answerOption`)
          node.unsupported = true
        }
      }
      if (it.type === 'group') {
        if (it.repeats === true) warn(`group "${it.linkId}": a repeating group is shown once`)
        node.items = mapItems(it.item, depth + 1)
      } else if (Array.isArray(it.item) && it.item.length) {
        // Questions under a question: kept, shown under it.
        node.items = mapItems(it.item, depth + 1)
      }
      return [node]
    })

  const items = mapItems(q.item, 0)
  const index = indexItems(items)
  for (const s of scores) {
    const m = meta[s.id] && typeof meta[s.id] === 'object' ? meta[s.id] : {}
    if (s.linkIds) {
      const unknown = s.linkIds.filter((id) => !index.has(id))
      if (unknown.length) warn(`score "${s.id}": it sums ${unknown.map((u) => `"${u}"`).join(', ')}, which the questionnaire does not have`)
      // The range the answers can reach, where the author gave none.
      const bounds = s.linkIds.map((id) => {
        const item = index.get(id)
        const w = (item?.options || []).map((o) => o.weight).filter((x) => x !== undefined)
        if (!w.length) return null
        // Several answers of a repeating choice add up.
        const plus = w.filter((x) => x > 0).reduce((a, b) => a + b, 0)
        const minus = w.filter((x) => x < 0).reduce((a, b) => a + b, 0)
        return item.repeats ? [Math.min(minus, Math.min(...w)), Math.max(plus, Math.max(...w))] : [Math.min(...w), Math.max(...w)]
      })
      if (bounds.length && bounds.every(Boolean)) {
        s.min = round(bounds.reduce((a, b) => a + b[0], 0) * s.factor)
        s.max = round(bounds.reduce((a, b) => a + b[1], 0) * s.factor)
      }
    }
    if (number(m.min) !== undefined) s.min = m.min
    if (number(m.max) !== undefined) s.max = m.max
    if (Array.isArray(m.bands)) {
      s.bands = m.bands
        .filter((b) => b && number(b.low) !== undefined && number(b.high) !== undefined)
        .map((b) => {
          for (const t of [b.code, b.interpretation]) if (t && typeof t === 'object') Object.keys(t).forEach((l) => langs.add(short(l)))
          return { low: b.low, high: b.high, code: b.code ?? '', ...(b.interpretation ? { interpretation: b.interpretation } : {}) }
        })
    }
  }
  for (const id of Object.keys(meta)) if (!scores.some((s) => s.id === id)) warn(`scores: "${id}" is not a score of this questionnaire`)

  return {
    id: String(q.id || ''),
    ...(q.url ? { url: q.url, canonical: q.version ? `${q.url}|${q.version}` : q.url } : {}),
    title: localized(q.title ?? q.name ?? q.id ?? '', q._title, baseLang, langs),
    ...(q.copyright ? { copyright: String(q.copyright) } : {}),
    lang: baseLang,
    langs: [...langs],
    items,
    scores
  }
}

const round = (n) => Math.round(n * 1e6) / 1e6

export function indexItems(items, out = new Map()) {
  for (const it of items || []) {
    out.set(it.linkId, it)
    if (it.items) indexItems(it.items, out)
  }
  return out
}

export const isAnswered = (v) => !(v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length))

// What an answer is compared by in enableWhen: a choice by its code or value.
function comparable(item, value) {
  if (item && CHOICE_TYPES.has(item.type)) {
    const o = item.options?.[value]
    return o ? (o.kind === 'coding' ? o.code : o.value) : null
  }
  return value
}

function ruleHolds(rule, item, raw) {
  if (rule.operator === 'exists') return rule.answer === false ? !isAnswered(raw) : isAnswered(raw)
  if (!isAnswered(raw)) return false
  if (Array.isArray(raw)) {
    return rule.operator === '!=' ? raw.every((v) => ruleHolds(rule, item, v)) : raw.some((v) => ruleHolds(rule, item, v))
  }
  const actual = comparable(item, raw)
  if (actual == null) return false
  const expected = rule.answer
  switch (rule.operator) {
    case '=':
      return String(actual) === String(expected ?? '')
    case '!=':
      return String(actual) !== String(expected ?? '')
    default: {
      const a = Number(actual)
      const b = Number(expected)
      if (Number.isNaN(a) || Number.isNaN(b)) return false
      return rule.operator === '>' ? a > b : rule.operator === '<' ? a < b : rule.operator === '>=' ? a >= b : rule.operator === '<=' ? a <= b : false
    }
  }
}

// linkIds of the items that show for these answers. An item under a hidden
// item is hidden; an answer to a hidden item counts for nothing, so a rule that
// reads it sees no answer.
export function enabledIds(model, answers = {}) {
  const index = indexItems(model.items)
  let on = new Set(index.keys())
  // A rule may read an item that another rule hides: settle in a few rounds.
  for (let round = 0; round < 8; round++) {
    const next = new Set()
    const seen = (id) => (on.has(id) ? answers[id] : undefined)
    const walk = (items, parentOn) => {
      for (const it of items || []) {
        const rules = it.enableWhen || []
        const results = rules.map((r) => ruleHolds(r, index.get(r.question), seen(r.question)))
        const own = !rules.length || (it.enableBehavior === 'any' ? results.some(Boolean) : results.every(Boolean))
        if (parentOn && own) next.add(it.linkId)
        walk(it.items, parentOn && own)
      }
    }
    walk(model.items, true)
    const same = next.size === on.size && [...next].every((id) => on.has(id))
    on = next
    if (same) break
  }
  return on
}

function weightOf(item, value) {
  if (!item || !isAnswered(value) || !CHOICE_TYPES.has(item.type)) return undefined
  let sum = 0
  let any = false
  for (const v of Array.isArray(value) ? value : [value]) {
    const w = item.options?.[v]?.weight
    if (w !== undefined) {
      sum += w
      any = true
    }
  }
  return any ? sum : undefined
}

// Scores for these answers: [{ id, value?, min?, max?, band?, answered, required,
// valid, computable }]. A score is valid once every item it sums that shows is
// answered and the value is inside its range.
export function computeScores(model, answers = {}, on = enabledIds(model, answers)) {
  const index = indexItems(model.items)
  return model.scores.map((s) => {
    const base = { id: s.id, min: s.min, max: s.max }
    if (!s.linkIds) return { ...base, answered: 0, required: 0, valid: false, computable: false }
    const ids = s.linkIds.filter((id) => on.has(id))
    const answered = ids.filter((id) => isAnswered(answers[id])).length
    let sum = 0
    let any = false
    for (const id of ids) {
      const w = weightOf(index.get(id), answers[id])
      if (w !== undefined) {
        sum += w
        any = true
      }
    }
    const value = any ? round(sum * s.factor) : undefined
    const inRange = value === undefined || ((s.min === undefined || value >= s.min) && (s.max === undefined || value <= s.max))
    const band = value === undefined ? undefined : (s.bands || []).find((b) => value >= b.low && value <= b.high)
    return { ...base, value, band, answered, required: ids.length, valid: value !== undefined && inRange && answered >= ids.length, computable: true }
  })
}

// One answer held to its item: the cleaned value, or an error text.
function cleanAnswer(item, value) {
  if (CHOICE_TYPES.has(item.type)) {
    const list = Array.isArray(value) ? value : [value]
    if (!item.repeats && list.length > 1) return { error: 'takes one answer' }
    if (list.length > (item.options?.length || 0)) return { error: 'too many answers' }
    for (const v of list) if (!Number.isInteger(v) || !item.options?.[v]) return { error: 'is not one of the answers offered' }
    const unique = [...new Set(list)].sort((a, b) => a - b)
    return { value: item.repeats ? unique : unique[0] }
  }
  if (item.type === 'boolean') return typeof value === 'boolean' ? { value } : { error: 'must be yes or no' }
  if (NUMBER_TYPES.has(item.type)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return { error: 'must be a number' }
    if (item.type === 'integer' && !Number.isInteger(value)) return { error: 'must be a whole number' }
    if (item.min !== undefined && value < item.min) return { error: `must be at least ${item.min}` }
    if (item.max !== undefined && value > item.max) return { error: `must be at most ${item.max}` }
    return { value }
  }
  if (typeof value !== 'string') return { error: 'must be text' }
  if (DATE_TYPES[item.type]) return DATE_TYPES[item.type].test(value) ? { value } : { error: 'is not a valid date or time' }
  const max = Math.min(item.maxLength ?? TEXT_MAX, TEXT_MAX)
  if (value.length > max) return { error: `may be ${max} characters at most` }
  if (item.type === 'url' && !/^[a-z][a-z0-9+.-]*:\S+$/i.test(value)) return { error: 'is not a link' }
  return { value }
}

// Answers as they arrived -> what can be trusted:
//   answers   only items that exist, show, take an answer, and whose value fits
//   missing   linkIds of required items that show and have no answer
//   errors    [{ linkId, message }] for values that do not fit their item
export function check(model, given = {}) {
  const index = indexItems(model.items)
  const src = given && typeof given === 'object' && !Array.isArray(given) ? given : {}
  const answers = {}
  const errors = []
  for (const [linkId, raw] of Object.entries(src)) {
    const item = index.get(linkId)
    if (!item || item.type === 'display' || item.type === 'group' || item.unsupported || item.readOnly) continue
    const value = typeof raw === 'string' ? raw.trim() : raw
    if (!isAnswered(value)) continue
    const r = cleanAnswer(item, value)
    if (r.error) errors.push({ linkId, message: r.error })
    else answers[linkId] = r.value
  }
  const on = enabledIds(model, answers)
  for (const id of Object.keys(answers)) if (!on.has(id)) delete answers[id]
  const missing = [...index.values()]
    .filter((it) => it.required && on.has(it.linkId) && it.type !== 'display' && it.type !== 'group' && !it.unsupported && !isAnswered(answers[it.linkId]))
    .map((it) => it.linkId)
  return { answers, missing, errors: errors.filter((e) => on.has(e.linkId)), on }
}

const VALUE_KEY = { boolean: 'valueBoolean', integer: 'valueInteger', decimal: 'valueDecimal', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime', url: 'valueUri' }

// Now as a FHIR dateTime with the local UTC offset.
export function fhirNow(d = new Date()) {
  const pad = (n) => String(Math.abs(n)).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
  )
}

// The QuestionnaireResponse for checked answers: the questionnaire's own item
// order, each answered question with its text, each valid score as a number.
// Items that do not show are left out; a group stays only if something in it
// was answered.
export function buildResponse(model, answers, { lang = model.lang, subject = null, author = null, authored = fhirNow() } = {}) {
  const on = enabledIds(model, answers)
  const text = (t) => pick(t, lang, model.lang) || undefined
  const answerOf = (it, v) => {
    if (CHOICE_TYPES.has(it.type)) {
      const o = it.options[v]
      if (o.kind === 'coding') return { valueCoding: { ...(o.system ? { system: o.system } : {}), code: o.code, display: text(o.label) } }
      return o.kind === 'integer' ? { valueInteger: o.value } : { valueString: o.value }
    }
    return { [VALUE_KEY[it.type] || 'valueString']: v }
  }
  const build = (items) =>
    (items || []).flatMap((it) => {
      if (!on.has(it.linkId) || it.type === 'display') return []
      const children = build(it.items)
      if (it.type === 'group') return children.length ? [{ linkId: it.linkId, text: text(it.text), item: children }] : []
      const v = answers[it.linkId]
      if (!isAnswered(v)) return []
      const answer = (Array.isArray(v) ? v : [v]).map((x) => answerOf(it, x))
      return [{ linkId: it.linkId, text: text(it.text), answer, ...(children.length ? { item: children } : {}) }]
    })
  const item = build(model.items)
  const results = computeScores(model, answers, on)
  model.scores.forEach((s, i) => {
    const r = results[i]
    if (!r.valid) return
    item.push({ linkId: s.id, text: text(s.title), answer: [s.type === 'integer' ? { valueInteger: Math.round(r.value) } : { valueDecimal: r.value }] })
  })
  return {
    resourceType: 'QuestionnaireResponse',
    language: lang,
    ...(model.canonical ? { questionnaire: model.canonical } : {}),
    status: 'completed',
    ...(subject ? { subject } : {}),
    authored,
    ...(author ? { author } : {}),
    item
  }
}
