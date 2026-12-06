// Browser side of quiz: checks the answers of each ```quiz block against the
// key the page carries. Nothing leaves the browser and nothing is remembered.
import './quiz.css'
import { isRight } from './quiz.mjs'

function read(form) {
  try {
    return JSON.parse(decodeURIComponent(form.dataset.quiz || ''))
  } catch {
    return null
  }
}

const marks = ['is-right', 'is-wrong', 'is-missed']

function clear(form) {
  form.querySelectorAll('.mdbook-quiz-question, .mdbook-quiz-option').forEach((n) => n.classList.remove(...marks))
  form.querySelectorAll('.mdbook-quiz-feedback, .mdbook-quiz-explain').forEach((n) => (n.hidden = true))
  const status = form.querySelector('.mdbook-quiz-status')
  status.textContent = ''
  status.classList.remove('is-error')
}

function check(form, data) {
  clear(form)
  const status = form.querySelector('.mdbook-quiz-status')
  const questions = [...form.querySelectorAll('.mdbook-quiz-question')]
  const picks = questions.map((q) =>
    [...q.querySelectorAll('input')].flatMap((input, i) => (input.checked ? [i] : []))
  )
  if (picks.some((p) => !p.length)) {
    status.textContent = data.incomplete
    status.classList.add('is-error')
    return
  }
  let right = 0
  questions.forEach((q, i) => {
    const key = data.key[i] || []
    const ok = isRight(key, picks[i])
    if (ok) right++
    q.classList.add(ok ? 'is-right' : 'is-wrong')
    q.querySelectorAll('.mdbook-quiz-option').forEach((option, j) => {
      const picked = picks[i].includes(j)
      if (picked) option.classList.add(key[j] ? 'is-right' : 'is-wrong')
      else if (key[j] && data.reveal) option.classList.add('is-missed')
      const feedback = option.querySelector('.mdbook-quiz-feedback')
      if (feedback && (picked || (data.reveal && key[j]))) feedback.hidden = false
    })
    const explain = q.querySelector('.mdbook-quiz-explain')
    if (explain && (ok || data.reveal)) explain.hidden = false
  })
  status.textContent = String(data.result)
    .replace('{right}', String(right))
    .replace('{total}', String(questions.length))
  form.querySelector('.mdbook-quiz-retry').hidden = false
}

function retry(form) {
  clear(form)
  form.reset()
  form.querySelector('.mdbook-quiz-retry').hidden = true
}

function downloadLink(data) {
  const a = document.createElement('a')
  a.className = 'mdbook-quiz-download'
  a.textContent = data.download
  a.download = `${data.questionnaire.id}.json`
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data.questionnaire, null, 2)], { type: 'application/fhir+json' })
  )
  return a
}

export default {
  onPage() {
    document.querySelectorAll('form.mdbook-quiz:not([data-ready])').forEach((form) => {
      const data = read(form)
      if (!data) return
      form.dataset.ready = ''
      form.addEventListener('submit', (e) => e.preventDefault())
      form.querySelector('.mdbook-quiz-check').addEventListener('click', () => check(form, data))
      form.querySelector('.mdbook-quiz-retry').addEventListener('click', () => retry(form))
      // Changing an answer after a check withdraws the verdict, so marks never
      // sit beside answers they were not given for.
      form.addEventListener('change', () => clear(form))
      if (data.questionnaire) form.querySelector('.mdbook-quiz-bar').append(downloadLink(data))
    })
  }
}
