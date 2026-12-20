// The text of a page as the search reads it.
//
// A page shows B₁₂ and 10⁹, and people type B12 and 10^9. So the typed form is added
// behind the text of each section. Only the search reads it: a result shows the title of
// its section, and an excerpt comes from the page itself.

import { raisedInHtml } from './raised.mjs'

const MARKED = /[⁰¹²³⁴-⁹₀-₉]/u
const SIGNS = /[⁰¹²³⁴-⁹⁺⁻₀-₉₊₋]/gu
const PLAIN = { '⁺': '+', '⁻': '-', '₊': '+', '₋': '-' }

/** A word as it is typed: B₁₂ and m² as B12 and m2, but 10⁹ and 10₃ as 10^9 and 10_3, because 109 and 103 are other numbers. */
export const typed = (word) =>
  word
    .replace(/(\p{Nd})(?=[⁰¹²³⁴-⁹⁺⁻])/gu, '$1^')
    .replace(/(\p{Nd})(?=[₀-₉₊₋])/gu, '$1_')
    .replace(SIGNS, (c) => PLAIN[c] ?? c.normalize('NFKC'))

/** The HTML of a page for the search index, with the typed forms at the end of each section. */
export function searchHtml(html) {
  const text = raisedInHtml(html)
  if (!MARKED.test(text)) return text
  return text
    .split(/(?=<h[1-6][\s>])/i)
    .map((section) => {
      const words = section.replace(/<[^<>]*>/g, ' ').split(/[\s\p{P}]+/u)
      const forms = new Set(words.filter((w) => MARKED.test(w)).map(typed))
      return forms.size ? `${section} ${[...forms].join(' ')}\n` : section
    })
    .join('')
}
