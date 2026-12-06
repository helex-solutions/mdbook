// A small FHIRPath evaluator for questionnaire scores — the part of the
// language that SDC `calculatedExpression`s are written in, run the same way
// in the reader's browser and on the server that checks a response.
//
// In: navigation (`item.where(linkId = 'q1').answer.value`), `repeat(item)`,
// arithmetic, comparison, `and`/`or`/`xor`/`implies`, `|`, `in`, `contains`,
// `iif()`, aggregates (`sum`, `count`, `avg`, `min`, `max`), `weight()` /
// `ordinal()`, number functions, variables (`%resource`, `%qresponse`, named
// variables, `%scores.<id>`). `%context` — the score's own item — is not.
//
// Out: dates and times, quantities with units, types (`is`, `as`, `ofType`),
// string functions, and anything that reaches outside the response. Such an
// expression is refused when the site is built, with the reason; it is never
// guessed at. No `eval`: the text is parsed into a tree and the tree is walked,
// with a cap on its size and on the work one evaluation may do.

export const MAX_LENGTH = 4000
const MAX_DEPTH = 64
const MAX_STEPS = 200000

// A value with an answer weight attached: an answer that is a string or a
// number, so `.weight()` can still find its weight after `.value`.
export class Weighted {
  constructor(value, weight) {
    this.value = value
    this.weight = weight
  }
}
const plain = (x) => (x instanceof Weighted ? x.value : x)

// --- tokens ------------------------------------------------------------------

const TOKEN =
  /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(\d+(?:\.\d+)?)(?!\w)|'((?:[^'\\]|\\.)*)'|(%`[^`]*`|%[A-Za-z_][A-Za-z0-9_]*)|(`[^`]*`|\$?[A-Za-z_][A-Za-z0-9_]*)|(<=|>=|!=|!~|[-+*/|=<>~().,[\]{}&])/y

function tokenize(text) {
  const out = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex
    const m = TOKEN.exec(text)
    if (!m || m.index !== at) throw new Error(`cannot read "${text.slice(at, at + 12)}"`)
    if (m[1] !== undefined) out.push({ k: 'num', v: Number(m[1]) })
    else if (m[2] !== undefined) out.push({ k: 'str', v: m[2].replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c] ?? c) })
    else if (m[3] !== undefined) out.push({ k: 'var', v: m[3].slice(1).replace(/^`|`$/g, '') })
    else if (m[4] !== undefined) out.push({ k: 'id', v: m[4].replace(/^`|`$/g, '') })
    else if (m[5] !== undefined) out.push({ k: 'op', v: m[5] })
  }
  return out
}

// --- parser ------------------------------------------------------------------

// Binary operators, lowest binding first (FHIRPath §6 precedence).
const LEVELS = [['implies'], ['or', 'xor'], ['and'], ['in', 'contains'], ['=', '~', '!=', '!~'], ['<', '>', '<=', '>='], ['|'], ['+', '-', '&'], ['*', '/', 'div', 'mod']]
const WORDS = new Set(['implies', 'or', 'xor', 'and', 'in', 'contains', 'div', 'mod'])

// name -> [min args, max args]. Anything else is refused.
export const FUNCTIONS = {
  where: [1, 1], select: [1, 1], repeat: [1, 1], exists: [0, 1], all: [1, 1], iif: [2, 3],
  empty: [0, 0], not: [0, 0], count: [0, 0], sum: [0, 0], avg: [0, 0], min: [0, 0], max: [0, 0],
  first: [0, 0], last: [0, 0], single: [0, 0], tail: [0, 0], distinct: [0, 0], hasValue: [0, 0],
  allTrue: [0, 0], anyTrue: [0, 0], allFalse: [0, 0], anyFalse: [0, 0],
  weight: [0, 0], ordinal: [0, 0], toInteger: [0, 0], toDecimal: [0, 0], round: [0, 1],
  abs: [0, 0], floor: [0, 0], ceiling: [0, 0], sqrt: [0, 0], power: [1, 1], ln: [0, 0], exp: [0, 0], truncate: [0, 0]
}
const LAZY = new Set(['where', 'select', 'repeat', 'exists', 'all', 'iif'])

export function parse(text) {
  const source = String(text ?? '')
  if (!source.trim()) throw new Error('the expression is empty')
  if (source.length > MAX_LENGTH) throw new Error(`the expression is longer than ${MAX_LENGTH} characters`)
  const toks = tokenize(source)
  let i = 0
  const peek = () => toks[i]
  const isOp = (v) => peek() && ((peek().k === 'op' && peek().v === v) || (peek().k === 'id' && WORDS.has(v) && peek().v === v))
  const expect = (v) => {
    if (!isOp(v)) throw new Error(`"${v}" expected${peek() ? ` before "${peek().v}"` : ' at the end'}`)
    i++
  }

  const binary = (level, depth) => {
    if (depth > MAX_DEPTH) throw new Error('the expression is nested too deeply')
    if (level === LEVELS.length) return unary(depth + 1)
    let left = binary(level + 1, depth + 1)
    for (;;) {
      const op = LEVELS[level].find((o) => isOp(o))
      if (!op) return left
      i++
      left = { t: 'bin', op, l: left, r: binary(level + 1, depth + 1) }
    }
  }
  const unary = (depth) => {
    if (isOp('-') || isOp('+')) {
      const op = peek().v
      i++
      const e = unary(depth + 1)
      return op === '-' ? { t: 'neg', e } : e
    }
    return postfix(term(depth), depth)
  }
  const args = (depth) => {
    expect('(')
    const list = []
    if (!isOp(')')) {
      list.push(binary(0, depth + 1))
      while (isOp(',')) {
        i++
        list.push(binary(0, depth + 1))
      }
    }
    expect(')')
    return list
  }
  const call = (name, target, depth) => {
    const spec = FUNCTIONS[name]
    if (!spec) throw new Error(`${name}() is not supported here`)
    const a = args(depth)
    if (a.length < spec[0] || a.length > spec[1]) throw new Error(`${name}() takes ${spec[0] === spec[1] ? spec[0] : `${spec[0]} to ${spec[1]}`} argument(s)`)
    return { t: 'call', name, args: a, target }
  }
  const term = (depth) => {
    const tok = peek()
    if (!tok) throw new Error('the expression ends too early')
    i++
    if (tok.k === 'num') return { t: 'lit', v: tok.v }
    if (tok.k === 'str') return { t: 'lit', v: tok.v }
    if (tok.k === 'var') return { t: 'var', name: tok.v }
    if (tok.k === 'op' && tok.v === '(') {
      const e = binary(0, depth + 1)
      expect(')')
      return e
    }
    if (tok.k === 'op' && tok.v === '{') {
      expect('}')
      return { t: 'empty' }
    }
    if (tok.k === 'id') {
      if (tok.v === 'true' || tok.v === 'false') return { t: 'lit', v: tok.v === 'true' }
      if (tok.v === '$this') return { t: 'this' }
      if (tok.v.startsWith('$')) throw new Error(`${tok.v} is not supported here`)
      if (WORDS.has(tok.v)) throw new Error(`"${tok.v}" cannot start a term`)
      if (isOp('(')) return call(tok.v, null, depth)
      return { t: 'member', target: null, name: tok.v }
    }
    throw new Error(`unexpected "${tok.v}"`)
  }
  const postfix = (node, depth) => {
    for (;;) {
      if (isOp('.')) {
        i++
        const tok = peek()
        if (!tok || tok.k !== 'id' || tok.v.startsWith('$')) throw new Error('a name is expected after "."')
        i++
        node = isOp('(') ? call(tok.v, node, depth) : { t: 'member', target: node, name: tok.v }
      } else if (isOp('[')) {
        i++
        const index = binary(0, depth + 1)
        expect(']')
        node = { t: 'index', target: node, index }
      } else return node
    }
  }

  const tree = binary(0, 0)
  if (i < toks.length) throw new Error(`unexpected "${toks[i].v}"`)
  return tree
}

// What a tree names: `linkIds` compared with linkId (`linkId = 'q1'`,
// `linkId in ('a' | 'b')`), the %variables it uses, and `%scores.<id>`.
export function mentions(tree) {
  const linkIds = new Set()
  const vars = new Set()
  const scores = new Set()
  const isLinkId = (n) => n?.t === 'member' && n.name === 'linkId'
  const literals = (n) => (n?.t === 'lit' && typeof n.v === 'string' ? [n.v] : n?.t === 'bin' && n.op === '|' ? [...literals(n.l), ...literals(n.r)] : [])
  const walk = (n) => {
    if (!n || typeof n !== 'object') return
    if (n.t === 'bin' && (n.op === '=' || n.op === '~' || n.op === 'in')) {
      if (isLinkId(n.l)) literals(n.r).forEach((x) => linkIds.add(x))
      if (isLinkId(n.r) && n.op !== 'in') literals(n.l).forEach((x) => linkIds.add(x))
    }
    if (n.t === 'bin' && n.op === 'contains' && isLinkId(n.r)) literals(n.l).forEach((x) => linkIds.add(x))
    if (n.t === 'var') vars.add(n.name)
    // %scores.<id>
    if (n.t === 'member' && n.target?.t === 'var' && n.target.name === 'scores') scores.add(n.name)
    for (const k of ['l', 'r', 'e', 'target', 'index']) walk(n[k])
    for (const a of n.args || []) walk(a)
  }
  walk(tree)
  return { linkIds, vars, scores }
}

// --- evaluation ---------------------------------------------------------------

const isObj = (x) => x !== null && typeof x === 'object' && !(x instanceof Weighted)
const num = (x) => {
  const v = plain(x)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}
const fix = (n) => (Number.isFinite(n) ? Math.round(n * 1e9) / 1e9 : undefined)

function single(c, what) {
  if (c.length > 1) throw new Error(`${what} needs one value, got ${c.length}`)
  return c[0]
}
// A collection as a boolean: [] -> empty, [true]/[false], one non-boolean -> true.
function truth(c) {
  if (!c.length) return undefined
  const v = plain(single(c, 'a condition'))
  return typeof v === 'boolean' ? v : true
}
const bool = (b) => (b === undefined ? [] : [b])

function same(a, b) {
  const x = plain(a)
  const y = plain(b)
  if (isObj(x) || isObj(y)) return isObj(x) && isObj(y) && JSON.stringify(x) === JSON.stringify(y)
  return x === y
}
function distinct(c) {
  const out = []
  for (const x of c) if (!out.some((y) => same(x, y))) out.push(x)
  return out
}

function member(focus, name) {
  const out = []
  for (const el of focus) {
    if (!isObj(el)) continue
    if (name === el.resourceType) {
      out.push(el)
      continue
    }
    let v = el[name]
    if (v === undefined) {
      // A choice element: `value` reads valueCoding, valueInteger, …
      const key = Object.keys(el).find((k) => k.length > name.length && k.startsWith(name) && /[A-Z]/.test(k[name.length]))
      if (key) v = el[key]
    }
    if (v === undefined || v === null) continue
    if (Array.isArray(v)) out.push(...v.filter((x) => x !== undefined && x !== null))
    else out.push(v)
  }
  return out
}

function compare(op, a, b) {
  const x = plain(a)
  const y = plain(b)
  if (typeof x !== typeof y || (typeof x !== 'number' && typeof x !== 'string')) throw new Error(`cannot compare ${typeof x} with ${typeof y}`)
  return op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y
}

function arithmetic(op, a, b) {
  const x = plain(a)
  const y = plain(b)
  if (op === '&') return [`${x ?? ''}${y ?? ''}`]
  if (op === '+' && typeof x === 'string' && typeof y === 'string') return [x + y]
  if (typeof x !== 'number' || typeof y !== 'number') throw new Error(`"${op}" needs numbers`)
  switch (op) {
    case '+': return [fix(x + y)]
    case '-': return [fix(x - y)]
    case '*': return [fix(x * y)]
    case '/': return y === 0 ? [] : [fix(x / y)]
    case 'div': return y === 0 ? [] : [Math.trunc(x / y)]
    case 'mod': return y === 0 ? [] : [fix(x % y)]
  }
  return []
}

function logic(op, l, r) {
  const a = truth(l)
  const b = truth(r)
  switch (op) {
    case 'and': return a === false || b === false ? [false] : a === true && b === true ? [true] : []
    case 'or': return a === true || b === true ? [true] : a === false && b === false ? [false] : []
    case 'xor': return a === undefined || b === undefined ? [] : [a !== b]
    case 'implies': return a === false ? [true] : a === true ? bool(b === undefined ? undefined : b) : b === true ? [true] : []
  }
  return []
}

// Evaluate a parsed tree. `env`: { resource, vars: { name: collection },
// scores: { id: number }, weightOf(coding) }.
export function evaluate(tree, env = {}) {
  let steps = 0
  const root = env.resource === undefined ? [] : [env.resource]

  const ev = (n, focus, self) => {
    if (++steps > MAX_STEPS) throw new Error('the expression does too much work')
    switch (n.t) {
      case 'lit': return [n.v]
      case 'empty': return []
      case 'this': return self === undefined ? focus : [self]
      case 'var': {
        if (n.name === 'resource' || n.name === 'qresponse') return root
        if (n.name === 'scores') return [env.scores || {}]
        if (env.vars && Object.hasOwn(env.vars, n.name)) return env.vars[n.name]
        throw new Error(`%${n.name} is not defined`)
      }
      case 'member': {
        if (n.target === null && self === undefined && focus === root && n.name === env.resource?.resourceType) return root
        const from = n.target === null ? (self === undefined ? focus : [self]) : ev(n.target, focus, self)
        if (n.target?.t === 'var' && n.target.name === 'scores') {
          const v = env.scores?.[n.name]
          return typeof v === 'number' && Number.isFinite(v) ? [v] : []
        }
        return member(from, n.name)
      }
      case 'index': {
        const c = ev(n.target, focus, self)
        const k = num(single(ev(n.index, focus, self), 'an index'))
        return k === undefined || k < 0 || !Number.isInteger(k) || k >= c.length ? [] : [c[k]]
      }
      case 'neg': {
        const c = ev(n.e, focus, self)
        if (!c.length) return []
        const v = num(single(c, '"-"'))
        if (v === undefined) throw new Error('"-" needs a number')
        return [-v]
      }
      case 'bin': return binary(n, focus, self)
      case 'call': return call(n, focus, self)
    }
    throw new Error('unknown node')
  }

  const binary = (n, focus, self) => {
    const { op } = n
    if (op === 'and' || op === 'or' || op === 'xor' || op === 'implies') return logic(op, ev(n.l, focus, self), ev(n.r, focus, self))
    const l = ev(n.l, focus, self)
    const r = ev(n.r, focus, self)
    if (op === '|') return distinct([...l, ...r])
    if (op === 'in') return l.length ? [r.some((x) => same(x, single(l, '"in"')))] : []
    if (op === 'contains') return r.length ? [l.some((x) => same(x, single(r, '"contains"')))] : []
    if (op === '&') return arithmetic('&', l.length ? single(l, '"&"') : '', r.length ? single(r, '"&"') : '')
    if (op === '=' || op === '!=' || op === '~' || op === '!~') {
      if (!l.length || !r.length) return op === '~' || op === '!~' ? [(l.length === r.length) === (op === '~')] : []
      const eq = l.length === r.length && l.every((x, k) => same(x, r[k]))
      return [op === '=' || op === '~' ? eq : !eq]
    }
    if (!l.length || !r.length) return []
    const a = single(l, `"${op}"`)
    const b = single(r, `"${op}"`)
    if (op === '<' || op === '>' || op === '<=' || op === '>=') return [compare(op, a, b)]
    return arithmetic(op, a, b)
  }

  const each = (c, fn) => {
    const out = []
    c.forEach((el) => out.push(...fn(el)))
    return out
  }
  const numbers = (c, what) =>
    c.map((x) => {
      const v = num(x)
      if (v === undefined) throw new Error(`${what}() needs numbers`)
      return v
    })
  const oneNumber = (c, what, fn) => {
    if (!c.length) return []
    const v = num(single(c, `${what}()`))
    if (v === undefined) throw new Error(`${what}() needs a number`)
    const r = fn(v)
    return r === undefined || Number.isNaN(r) ? [] : [fix(r)]
  }

  const call = (n, focus, self) => {
    const input = n.target === null ? (self === undefined ? focus : [self]) : ev(n.target, focus, self)
    const arg = (k, f = input, s) => ev(n.args[k], f, s)
    switch (n.name) {
      case 'where': return input.filter((el) => truth(arg(0, [el], el)) === true)
      case 'select': return each(input, (el) => arg(0, [el], el))
      case 'repeat': {
        const out = []
        let next = input
        for (let round = 0; next.length && round < 50; round++) {
          next = each(next, (el) => arg(0, [el], el)).filter((x) => !out.includes(x))
          out.push(...next)
        }
        return out
      }
      case 'exists': return [n.args.length ? input.some((el) => truth(arg(0, [el], el)) === true) : input.length > 0]
      case 'all': return [input.every((el) => truth(arg(0, [el], el)) === true)]
      case 'iif': {
        const c = truth(arg(0, input, self))
        if (c === true) return arg(1, input, self)
        return n.args.length > 2 ? arg(2, input, self) : []
      }
      case 'empty': return [input.length === 0]
      case 'not': return bool(truth(input) === undefined ? undefined : !truth(input))
      case 'count': return [input.length]
      case 'hasValue': return [input.length === 1 && !isObj(input[0])]
      case 'first': return input.slice(0, 1)
      case 'last': return input.slice(-1)
      case 'tail': return input.slice(1)
      case 'single': return input.length ? [single(input, 'single()')] : []
      case 'distinct': return distinct(input)
      case 'allTrue': return [input.every((x) => plain(x) === true)]
      case 'anyTrue': return [input.some((x) => plain(x) === true)]
      case 'allFalse': return [input.every((x) => plain(x) === false)]
      case 'anyFalse': return [input.some((x) => plain(x) === false)]
      // aggregate($this + $total, 0): an empty input sums to 0.
      case 'sum': return [fix(numbers(input, 'sum').reduce((a, b) => a + b, 0))]
      case 'avg': return input.length ? [fix(numbers(input, 'avg').reduce((a, b) => a + b, 0) / input.length)] : []
      case 'min': return input.length ? [Math.min(...numbers(input, 'min'))] : []
      case 'max': return input.length ? [Math.max(...numbers(input, 'max'))] : []
      case 'weight':
      case 'ordinal':
        return input.flatMap((el) => {
          if (el instanceof Weighted) return el.weight === undefined ? [] : [el.weight]
          if (isObj(el)) {
            const w = env.weightOf?.(el)
            return w === undefined ? [] : [w]
          }
          return []
        })
      case 'toInteger':
        return input.length
          ? (() => {
              const v = plain(single(input, 'toInteger()'))
              if (typeof v === 'number') return Number.isInteger(v) ? [v] : []
              if (typeof v === 'boolean') return [v ? 1 : 0]
              if (typeof v === 'string' && /^[+-]?\d+$/.test(v)) return [Number(v)]
              return []
            })()
          : []
      case 'toDecimal':
        return input.length
          ? (() => {
              const v = plain(single(input, 'toDecimal()'))
              if (typeof v === 'number') return [v]
              if (typeof v === 'boolean') return [v ? 1 : 0]
              if (typeof v === 'string' && /^[+-]?\d+(\.\d+)?$/.test(v)) return [Number(v)]
              return []
            })()
          : []
      case 'round': {
        const p = n.args.length ? num(single(arg(0, root), 'round()')) : 0
        if (p === undefined || p < 0 || !Number.isInteger(p)) throw new Error('round() takes a whole number of decimals')
        return oneNumber(input, 'round', (v) => Math.sign(v) * Math.round(Math.abs(v) * 10 ** p) / 10 ** p)
      }
      case 'abs': return oneNumber(input, 'abs', Math.abs)
      case 'floor': return oneNumber(input, 'floor', Math.floor)
      case 'ceiling': return oneNumber(input, 'ceiling', Math.ceil)
      case 'truncate': return oneNumber(input, 'truncate', Math.trunc)
      case 'sqrt': return oneNumber(input, 'sqrt', (v) => (v < 0 ? undefined : Math.sqrt(v)))
      case 'ln': return oneNumber(input, 'ln', (v) => (v <= 0 ? undefined : Math.log(v)))
      case 'exp': return oneNumber(input, 'exp', Math.exp)
      case 'power': {
        const e = num(single(arg(0, root), 'power()'))
        if (e === undefined) return []
        return oneNumber(input, 'power', (v) => v ** e)
      }
    }
    throw new Error(`${n.name}() is not supported here`)
  }

  return ev(tree, root, undefined)
}

// One number from an expression, or undefined: an empty result, more than one
// value, something that is not a number, or an error while it ran.
export function numberOf(tree, env) {
  try {
    const c = evaluate(tree, env)
    if (c.length !== 1) return undefined
    const v = plain(c[0])
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && /^[+-]?\d+(\.\d+)?$/.test(v.trim())) return Number(v)
    return undefined
  } catch {
    return undefined
  }
}
