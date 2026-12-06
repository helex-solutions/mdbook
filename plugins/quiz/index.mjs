// quiz: a self-check the reader answers on the page.
//
//   ```quiz title="HTTP methods"
//   ? Which HTTP method is idempotent?
//   - POST
//   + PUT
//     > Right: repeating it leaves the same state.
//   - PATCH
//   ```
//
// The questions and answers are ordinary HTML written at build time — a form
// that reads and prints without script. The script only checks the answers,
// in the reader's browser.
//
// Self-check only: the answer key is in the page, where anyone can read it, and
// nothing the reader picks is sent or stored anywhere. Do not use it for grades.
//
// Options (`plugins: { quiz: { … } }`):
//   reveal: true            after Check, also mark the right answers not picked
//   questionnaire: true     offer the quiz as a FHIR Questionnaire to download
//   labels: { check, retry, result, incomplete, questionnaire }
//                           the texts, for a site that is not in English;
//                           `result` may use {right} and {total}
import { parseQuiz, keyOf, isRight, toQuestionnaire } from './quiz.mjs'

export { parseQuiz, keyOf, isRight, toQuestionnaire }

export const QUIZ_INFO = /^quiz\b/i

export const LABELS = {
  check: 'Check',
  retry: 'Try again',
  result: '{right} of {total} correct',
  incomplete: 'Answer every question first.',
  questionnaire: 'FHIR Questionnaire'
}

export function labelsOf(options = {}) {
  const given = options.labels && typeof options.labels === 'object' ? options.labels : {}
  const out = { ...LABELS }
  for (const k of Object.keys(LABELS)) if (typeof given[k] === 'string' && given[k].trim()) out[k] = given[k]
  return out
}

// Resource id for the download: from the title when there is one, so two
// pages' quizzes do not both save as quiz-1.json.
export const idOf = (title, no) => {
  const slug = String(title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
  return slug ? `quiz-${slug}` : `quiz-${no}`
}

const titleOf = (info) => {
  const m = /\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(String(info || '').replace(QUIZ_INFO, ''))
  return (m?.[1] ?? m?.[2] ?? '').trim()
}

export default {
  name: 'quiz',

  markdown(md, ctx = {}) {
    const options = ctx.options || {}
    const labels = labelsOf(options)
    const esc = md.utils.escapeHtml
    const fence = md.renderer.rules.fence
    md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
      const token = tokens[idx]
      if (!QUIZ_INFO.test(token.info || '')) return fence(tokens, idx, opts, env, self)
      const quiz = parseQuiz(token.content)
      const title = titleOf(token.info)
      // Input names must not repeat on a page, or two quizzes would share a radio group.
      env.mdbookQuizCount = (env.mdbookQuizCount || 0) + 1
      const no = env.mdbookQuizCount
      // Question, answer and feedback texts are inline Markdown (code, emphasis, math).
      const inline = (s) => md.renderInline(s, { ...env })
      const data = {
        key: keyOf(quiz),
        result: labels.result,
        incomplete: labels.incomplete,
        ...(options.reveal === true ? { reveal: true } : {}),
        ...(options.questionnaire === true
          ? { questionnaire: toQuestionnaire(quiz, { id: idOf(title, no), title }), download: labels.questionnaire }
          : {})
      }
      const questions = quiz.questions
        .map((q, i) => {
          const name = `quiz-${no}-q${i + 1}`
          const answers = q.options
            .map(
              (o, j) =>
                `<div class="mdbook-quiz-option">` +
                `<label><input type="${q.multiple ? 'checkbox' : 'radio'}" name="${name}" value="${j}">` +
                `<span>${inline(o.text)}</span></label>` +
                (o.feedback ? `<p class="mdbook-quiz-feedback" hidden>${inline(o.feedback)}</p>` : '') +
                `</div>`
            )
            .join('')
          return (
            `<fieldset class="mdbook-quiz-question">` +
            `<legend><span class="mdbook-quiz-no">${i + 1}.</span> ${inline(q.text)}</legend>` +
            answers +
            (q.explain ? `<p class="mdbook-quiz-explain" hidden>${inline(q.explain)}</p>` : '') +
            `</fieldset>`
          )
        })
        .join('')
      return (
        `<form class="mdbook-quiz" v-pre data-quiz="${esc(encodeURIComponent(JSON.stringify(data)))}">` +
        (title ? `<p class="mdbook-quiz-title">${esc(title)}</p>` : '') +
        questions +
        `<div class="mdbook-quiz-bar">` +
        `<button type="button" class="mdbook-quiz-check">${esc(labels.check)}</button>` +
        `<button type="button" class="mdbook-quiz-retry" hidden>${esc(labels.retry)}</button>` +
        `<span class="mdbook-quiz-status" role="status"></span>` +
        `</div></form>`
      )
    }
  },

  theme: './theme.mjs'
}
