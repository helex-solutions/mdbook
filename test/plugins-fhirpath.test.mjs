// The FHIRPath subset behind questionnaire scores, and the scores built on it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse, evaluate, numberOf, mentions, Weighted, MAX_LENGTH } from '../plugins/questionnaire/fhirpath.mjs'
import { toModel, computeScores, buildResponse } from '../plugins/questionnaire/engine.mjs'

const QR = {
  resourceType: 'QuestionnaireResponse',
  item: [
    { linkId: 'a', answer: [{ valueInteger: 3 }] },
    { linkId: 'g', item: [{ linkId: 'b', answer: [{ valueDecimal: 1.5 }] }, { linkId: 'c', answer: [{ valueString: 'x' }, { valueString: 'y' }] }] }
  ]
}
const run = (e, env = {}) => evaluate(parse(e), { resource: QR, ...env })

test('fhirpath: navigation, where, repeat, choice values, indexes', () => {
  assert.deepEqual(run("%resource.item.where(linkId = 'a').answer.value"), [3])
  assert.deepEqual(run("QuestionnaireResponse.item.where(linkId = 'a').answer.valueInteger"), [3])
  assert.deepEqual(run("%resource.item.where(linkId = 'b').answer.value"), [], 'b is inside a group')
  assert.deepEqual(run("%resource.repeat(item).where(linkId = 'b').answer.value"), [1.5])
  assert.deepEqual(run("%resource.repeat(item).where(linkId = 'c').answer.value[1]"), ['y'])
  assert.deepEqual(run("%resource.repeat(item).linkId.count()"), [4])
  assert.deepEqual(run("%resource.repeat(item).where(linkId in ('a' | 'b')).answer.value.sum()"), [4.5])
})

test('fhirpath: arithmetic, precedence, empty propagation and division by zero', () => {
  assert.deepEqual(run('1 + 2 * 3'), [7])
  assert.deepEqual(run('(1 + 2) * 3'), [9])
  assert.deepEqual(run('-2 + 5'), [3])
  assert.deepEqual(run('7 div 2 + 7 mod 2'), [4])
  assert.deepEqual(run('0.1 + 0.2'), [0.3])
  assert.deepEqual(run('1 / 0'), [])
  assert.deepEqual(run('{} + 1'), [])
  assert.deepEqual(run("'a' + 'b' & {}"), ['ab'])
  assert.deepEqual(run('(81 / (180 / 100).power(2)).round(1)'), [25])
  assert.deepEqual(run('2.5.round()'), [3])
  assert.deepEqual(run('(-2.5).round()'), [-3])
  assert.deepEqual(run('16.sqrt() + (-3).abs() + 2.7.floor() + 2.1.ceiling()'), [12])
})

test('fhirpath: logic is three-valued; comparisons; iif is lazy', () => {
  assert.deepEqual(run('true and {}'), [])
  assert.deepEqual(run('false and {}'), [false])
  assert.deepEqual(run('true or {}'), [true])
  assert.deepEqual(run('{} implies false'), [])
  assert.deepEqual(run('false implies {}'), [true])
  assert.deepEqual(run('true xor false'), [true])
  assert.deepEqual(run('3 >= 3 and 2 < 3'), [true])
  assert.deepEqual(run("iif(1 > 2, 1 / 0, 'no')"), ['no'])
  assert.deepEqual(run('iif({}, 1, 2)'), [2])
  assert.deepEqual(run('iif({}, 1)'), [])
  assert.deepEqual(run('(1 | 2 | 2).count()'), [2])
  assert.deepEqual(run('2 in (1 | 2)'), [true])
  assert.deepEqual(run('{}.empty() and (1 | 2).exists($this > 1) and (1 | 2).all($this > 0)'), [true])
})

test('fhirpath: weight() reads the weight kept beside an answer', () => {
  const coding = { code: 'm' }
  const res = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer: [{ valueCoding: coding }, { valueString: new Weighted('s', 4) }] }] }
  const env = { resource: res, weightOf: (c) => (c === coding ? 2 : undefined) }
  assert.deepEqual(evaluate(parse("%resource.item.where(linkId='q').answer.value.weight().sum()"), env), [6])
  assert.deepEqual(evaluate(parse("%resource.item.answer.value.ordinal()"), env), [2, 4])
  assert.deepEqual(evaluate(parse("%resource.item.answer.value.where($this = 's').count()"), env), [1], 'a weighted string still equals its text')
})

test('fhirpath: variables and %scores', () => {
  assert.deepEqual(run('%x * 2', { vars: { x: [21] } }), [42])
  assert.deepEqual(run('%scores.total + 1', { scores: { total: 9 } }), [10])
  assert.deepEqual(run('%scores.missing + 1', { scores: {} }), [])
  assert.throws(() => run('%nobody'), /%nobody is not defined/)
})

test('fhirpath: what is outside the subset is refused when parsed, with the reason', () => {
  assert.throws(() => parse('today()'), /today\(\) is not supported/)
  assert.throws(() => parse("%resource.item.ofType(string)"), /ofType\(\) is not supported/)
  assert.throws(() => parse('@2020-01-01'), /cannot read/)
  assert.throws(() => parse('1 +'), /ends too early/)
  assert.throws(() => parse('(1 + 2'), /"\)" expected/)
  assert.throws(() => parse('iif(1)'), /takes 2 to 3/)
  assert.throws(() => parse('$index'), /not supported/)
  assert.throws(() => parse(''), /empty/)
  assert.throws(() => parse('1+'.repeat(MAX_LENGTH)), /longer than/)
  assert.throws(() => parse('('.repeat(200) + '1' + ')'.repeat(200)), /nested too deeply/)
})

test('fhirpath: work is capped; a failure is no number, not an exception', () => {
  const big = { resourceType: 'QuestionnaireResponse', item: Array.from({ length: 2000 }, (_, k) => ({ linkId: `i${k}`, answer: [{ valueInteger: 1 }] })) }
  const heavy = parse('%resource.item.select(%resource.item.select(%resource.item.count())).count()')
  assert.throws(() => evaluate(heavy, { resource: big }), /too much work/)
  assert.equal(numberOf(heavy, { resource: big }), undefined)
  assert.equal(numberOf(parse("'12'"), { resource: QR }), 12)
  assert.equal(numberOf(parse('1 | 2'), { resource: QR }), undefined, 'two values are not a score')
  assert.equal(numberOf(parse('true'), { resource: QR }), undefined)
})

test('fhirpath: mentions lists the linkIds compared with linkId, the variables and the scores', () => {
  const m = mentions(parse("%resource.item.where(linkId = 'q1').answer.value + %resource.repeat(item).where(linkId in ('q2' | 'q3')).count() + %w + %scores.s + iif(%w = 'q9', 1, 0)"))
  assert.deepEqual([[...m.linkIds].sort(), [...m.vars].sort(), [...m.scores]], [['q1', 'q2', 'q3'], ['resource', 'scores', 'w'], ['s']], "'q9' is compared with a variable, not with linkId")
  assert.throws(() => evaluate(parse('%context.answer.value'), { resource: QR }), /%context is not defined/)
})

// --- scores in the engine ---------------------------------------------------

const W = 'http://hl7.org/fhir/StructureDefinition/itemWeight'
const CALC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression'
const VAR = 'http://hl7.org/fhir/StructureDefinition/variable'
const MAXV = 'http://hl7.org/fhir/StructureDefinition/maxValue'
const opt = (code, w) => ({ valueCoding: { code, display: code }, extension: [{ url: W, valueDecimal: w }] })
const calc = (expression, more = []) => [{ url: CALC, valueExpression: { language: 'text/fhirpath', expression } }, ...more]
const variable = (name, expression, language = 'text/fhirpath') => ({ url: VAR, valueExpression: { name, language, expression } })
const choice = (linkId) => ({ linkId, type: 'choice', required: true, answerOption: [opt('n', 0), opt('s', 1), opt('m', 2)] })
const scoreItem = (linkId, expression, type = 'integer', more = []) => ({ linkId, type, readOnly: true, extension: calc(expression, more) })

const Q = {
  resourceType: 'Questionnaire',
  extension: [variable('h', "%resource.repeat(item).where(linkId='height').answer.value"), variable('unused', "%resource.item.where(linkId='nope').answer.value")],
  item: [
    { linkId: 'part1', type: 'group', item: [choice('a'), choice('b'), scoreItem('p1', "%resource.repeat(item).where(linkId='a').answer.value.weight() + %resource.repeat(item).where(linkId='b').answer.value.weight()", 'integer', [{ url: MAXV, valueInteger: 4 }])] },
    { linkId: 'body', type: 'group', item: [{ linkId: 'height', type: 'decimal' }, { linkId: 'weight', type: 'decimal' }] },
    scoreItem('bmi', "(%resource.repeat(item).where(linkId='weight').answer.value / (%h / 100).power(2)).round(1)", 'decimal'),
    scoreItem('flag', 'iif(%scores.p1 >= 3, 1, 0)'),
    scoreItem('twice', "%resource.repeat(item).where(linkId='p1').answer.value * 2"),
    scoreItem('later', '%scores.twice + 1')
  ]
}

test('scores: expressions beside weight sums, with variables, other scores and their order', () => {
  const warnings = []
  const m = toModel(Q, {}, (w) => warnings.push(w))
  assert.deepEqual(warnings, [])
  const by = Object.fromEntries(m.scores.map((s) => [s.id, s]))
  assert.deepEqual(by.p1.reads.sort(), ['a', 'b'])
  assert.equal(by.p1.parent, 'part1')
  assert.equal(by.p1.max, 4, 'maxValue on the score item is its range')
  assert.deepEqual(by.bmi.reads.sort(), ['height', 'weight'], 'through %h, not through the unused variable')
  assert.deepEqual(by.bmi.vars.map((v) => v.name), ['h'], 'only the variables it uses are kept')
  assert.deepEqual([by.flag.after, by.twice.after, by.later.after], [['p1'], ['p1'], ['twice']])
  assert.deepEqual(by.later.reads.sort(), ['a', 'b'], 'a score built on scores reads their questions')
  // `later` is listed before nothing it needs, but waits for it all the same.
  const values = (answers) => Object.fromEntries(computeScores(m, answers).map((r) => [r.id, r.valid ? r.value : null]))
  assert.deepEqual(values({ a: 2, b: 1, height: 180, weight: 81 }), { p1: 3, bmi: 25, flag: 1, twice: 6, later: 7 })
  assert.deepEqual(values({ a: 0, b: 1 }), { p1: 1, bmi: null, flag: 0, twice: 2, later: 3 })
  // A score that builds on an invalid score has no value at all, whatever it would compute.
  assert.deepEqual(values({ a: 2 }), { p1: null, bmi: null, flag: null, twice: null, later: null })
  const flag = computeScores(m, { a: 2 }).find((r) => r.id === 'flag')
  assert.deepEqual([flag.value, flag.answered, flag.required], [undefined, 1, 2])
  // The response carries the valid ones as numbers.
  const qr = buildResponse(m, { a: 2, b: 2, height: 200, weight: 80 })
  assert.deepEqual(qr.item.filter((i) => ['bmi', 'later'].includes(i.linkId)).map((i) => i.answer[0]), [{ valueDecimal: 20 }, { valueInteger: 9 }])
})

test('scores: a score out of its range, or reading a question that does not show, is not valid', () => {
  const q = {
    resourceType: 'Questionnaire',
    item: [
      { linkId: 'n', type: 'integer' },
      { linkId: 'gate', type: 'boolean' },
      { linkId: 'extra', type: 'integer', enableWhen: [{ question: 'gate', operator: '=', answerBoolean: true }] },
      scoreItem('s', "%resource.item.where(linkId='n').answer.value * 10", 'integer', [{ url: MAXV, valueInteger: 50 }]),
      scoreItem('t', "%resource.item.where(linkId='n').answer.value + %resource.item.where(linkId='extra').answer.value.select(iif($this > 0, $this, 0)).sum()")
    ]
  }
  const m = toModel(q)
  const r = (answers) => computeScores(m, answers).map((x) => [x.id, x.value, x.valid])
  assert.deepEqual(r({ n: 4 }), [['s', 40, true], ['t', 4, true]], 'an empty sum() is 0')
  assert.deepEqual(r({ n: 6 })[0], ['s', 60, false], 'outside its range')
  assert.deepEqual(r({})[0], ['s', undefined, false], 'unanswered')
  assert.deepEqual(r({ n: 1, gate: false, extra: 5 })[1], ['t', 1 + 0, true], 'the hidden answer is not read, and not required')
  assert.deepEqual(r({ n: 1, gate: true, extra: 5 })[1], ['t', 6, true])
})

test('scores: what cannot be computed is reported when the site is built, and never computed', () => {
  const q = {
    resourceType: 'Questionnaire',
    item: [
      { linkId: 'n', type: 'integer' },
      scoreItem('dated', 'today().toString().length()'),
      scoreItem('own', '%context.answer.value'),
      scoreItem('typo', "%resource.item.where(linkId = 'nn').answer.value"),
      scoreItem('undeclared', '%weight * 2'),
      scoreItem('ghost', '%scores.nobody + 1'),
      scoreItem('l1', '%scores.l2 + 1'),
      scoreItem('l2', '%scores.l1 + 1'),
      scoreItem('onLoop', '%scores.l1'),
      { linkId: 'cql', type: 'integer', readOnly: true, extension: calc('1', [variable('v', 'x', 'text/cql')]) }
    ]
  }
  const warnings = []
  const m = toModel(q, {}, (w) => warnings.push(w))
  assert.equal(warnings.length, 9, warnings.join('\n'))
  assert.match(warnings.join('\n'), /"own": it names %context/)
  assert.match(warnings.join('\n'), /"typo": it reads "nn", which the questionnaire does not have/)
  assert.match(warnings.join('\n'), /"dated": today\(\) is not supported/)
  assert.match(warnings.join('\n'), /"undeclared": it names %weight/)
  assert.match(warnings.join('\n'), /"ghost": it names %scores.nobody/)
  assert.match(warnings.join('\n'), /"l1": it is in, or builds on, a loop/)
  assert.match(warnings.join('\n'), /"onLoop": it is in, or builds on, a loop/)
  assert.match(warnings.join('\n'), /variable "v" is in text\/cql/)
  const results = computeScores(m, { n: 1 })
  assert.deepEqual(results.filter((r) => !['cql', 'typo'].includes(r.id)).map((r) => r.computable), [false, false, false, false, false, false, false])
  assert.equal(results.find((r) => r.id === 'cql').value, 1, 'the CQL variable is dropped; the expression itself is fine')
})

test('scores: an expression that names no question reads every question with weights, or all of them', () => {
  const all = "%resource.repeat(item).answer.value.weight().sum()"
  const q = { resourceType: 'Questionnaire', item: [choice('a'), choice('b'), { linkId: 'note', type: 'string' }, scoreItem('s', all)] }
  const m = toModel(q)
  assert.deepEqual(m.scores[0].reads, ['a', 'b'], 'the questions with weights')
  const r = (answers) => computeScores(m, answers).map((x) => [x.value, x.valid, x.answered, x.required])[0]
  assert.deepEqual(r({}), [0, false, 0, 2], 'no answers: not a valid 0')
  assert.deepEqual(r({ a: 2 }), [2, false, 1, 2], 'half answered: not valid')
  assert.deepEqual(r({ a: 2, b: 1 }), [3, true, 2, 2])
  const plain = toModel({ resourceType: 'Questionnaire', item: [{ linkId: 'x', type: 'integer' }, { linkId: 'y', type: 'integer' }, scoreItem('n', '%resource.item.answer.value.count()')] })
  assert.deepEqual(plain.scores[0].reads, ['x', 'y'], 'no weights anywhere: every question')
})
