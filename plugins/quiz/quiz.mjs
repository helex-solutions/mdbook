// The quiz format, shared by the build (index.mjs) and the browser (theme.mjs).
//
//   ? Which HTTP method is idempotent?
//   - POST
//   + PUT
//     > Right: repeating it leaves the same state.
//   - PATCH
//
// `?` starts a question, `+` a right answer, `-` a wrong one, and a `>` line is
// feedback for the answer above it (or, before the first answer, an explanation
// of the question). A line with no marker continues the text above it. A
// question with more than one `+` takes several answers.

// Text -> { questions: [{ text, explain, multiple, options: [{ text, correct, feedback }] }] }.
// Throws, naming the question, on a quiz that cannot be checked.
export function parseQuiz(src) {
  const questions = []
  let q = null
  let last = null // the object a continuation line extends, and the field
  const add = (obj, field, text) => {
    obj[field] = obj[field] ? `${obj[field]} ${text}` : text
    last = [obj, field]
  }
  for (const raw of String(src || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = /^([?+\->])(?:\s+(.*))?$/.exec(line)
    const mark = m?.[1]
    const text = (m ? m[2] || '' : line).trim()
    if (mark === '?') {
      q = { text: '', explain: '', multiple: false, options: [] }
      questions.push(q)
      add(q, 'text', text)
    } else if (!q) {
      throw new Error(`quiz: "${line}" comes before the first question. Start a question with "? ".`)
    } else if (mark === '+' || mark === '-') {
      const option = { text: '', correct: mark === '+', feedback: '' }
      q.options.push(option)
      add(option, 'text', text)
    } else if (mark === '>') {
      const target = q.options.at(-1)
      if (target) add(target, 'feedback', text)
      else add(q, 'explain', text)
    } else {
      add(last[0], last[1], text)
    }
  }
  if (!questions.length) throw new Error('quiz: no question found. Start one with "? ".')
  questions.forEach((question, i) => {
    const n = i + 1
    if (!question.text) throw new Error(`quiz: question ${n} has no text.`)
    if (question.options.length < 2) throw new Error(`quiz: question ${n} needs at least two answers.`)
    if (question.options.some((o) => !o.text)) throw new Error(`quiz: question ${n} has an answer with no text.`)
    const right = question.options.filter((o) => o.correct).length
    if (!right) throw new Error(`quiz: question ${n} has no right answer. Mark it with "+".`)
    question.multiple = right > 1
  })
  return { questions }
}

// The answer key the page carries: one array of 0/1 per question.
export const keyOf = (quiz) => quiz.questions.map((q) => q.options.map((o) => (o.correct ? 1 : 0)))

// One question's verdict. `chosen` is the list of picked option indexes.
// A question counts as right only when exactly the right answers are picked.
export function isRight(key, chosen) {
  const picked = new Set(chosen)
  return key.every((right, i) => Boolean(right) === picked.has(i))
}

const WEIGHT = 'http://hl7.org/fhir/StructureDefinition/itemWeight'
const CALCULATED = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression'
// Inline Markdown -> the plain text a FHIR string holds.
export const plain = (s) =>
  String(s)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_]+)[*_](?![\w*])/g, '$1$2')
    .trim()

const code = (i) => (i < 26 ? String.fromCharCode(97 + i) : `o${i + 1}`)

// The quiz as a FHIR R5 Questionnaire: each answer option carries a weight (1
// right, 0 wrong) and a read-only item sums the weights of the chosen answers.
// Feedback texts are not part of it — FHIR has no standard place for them.
export function toQuestionnaire(quiz, { id = 'quiz', title = '' } = {}) {
  const item = quiz.questions.map((q, i) => ({
    linkId: `q${i + 1}`,
    text: plain(q.text),
    type: 'coding',
    answerConstraint: 'optionsOnly',
    required: true,
    ...(q.multiple ? { repeats: true } : {}),
    answerOption: q.options.map((o, j) => ({
      extension: [{ url: WEIGHT, valueDecimal: o.correct ? 1 : 0 }],
      valueCoding: { code: code(j), display: plain(o.text) }
    }))
  }))
  const ids = item.map((it) => `'${it.linkId}'`).join(' | ')
  item.push({
    linkId: 'score',
    text: 'Score',
    type: 'decimal',
    readOnly: true,
    extension: [
      {
        url: CALCULATED,
        valueExpression: {
          language: 'text/fhirpath',
          expression: `%resource.item.where(linkId in (${ids})).answer.value.weight().sum()`
        }
      }
    ]
  })
  return {
    resourceType: 'Questionnaire',
    id,
    ...(title ? { title } : {}),
    status: 'draft',
    item
  }
}
