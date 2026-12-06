// Slides from one page. In presentation mode, a page with `slides: true` in its
// frontmatter is shown one part at a time. A part ends at a `---` line (a
// thematic break) at the top level of the page; a page without one is cut
// before each `##` heading. What comes before the first cut is the title slide.
//
// Nothing is moved: each top-level block gets the number of its slide, and the
// blocks of the other slides are hidden by a class. They keep their layout off
// screen, so a diagram on a later slide is drawn at its real size. Leaving the
// mode takes every mark off again, and the page reads as one page.
//
// No `vitepress` import here, so the DOM logic is testable on its own.

const SLIDE = 'data-mdbook-slide'
export const OFF = 'mdbook-slide-off'
export const BREAK = 'mdbook-slide-break'

// The page's content: the element whose children are the page's blocks.
export const contentRoot = (doc = document) => doc.querySelector('.VPDoc .vp-doc > div') || doc.querySelector('.vp-doc > div')

// Number the blocks; returns how many slides there are (1 when the page has no cut).
export function splitSlides(root) {
  if (!root) return 0
  const blocks = [...root.children]
  const byRule = blocks.some((el) => el.tagName === 'HR')
  let k = 0
  let started = false
  for (const el of blocks) {
    if (byRule && el.tagName === 'HR') {
      el.classList.add(BREAK)
      if (started) k++
      started = false
      continue
    }
    if (!byRule && el.tagName === 'H2' && started) k++
    el.setAttribute(SLIDE, String(k))
    started = true
  }
  // A cut at the very end leaves no slide behind it.
  return started ? k + 1 : Math.max(k, 1)
}

// Show slide `k` (0-based), hide the others.
export function showSlide(root, k) {
  if (!root) return
  for (const el of root.children) {
    if (!el.hasAttribute(SLIDE)) continue
    el.classList.toggle(OFF, el.getAttribute(SLIDE) !== String(k))
  }
}

export function clearSlides(root) {
  if (!root) return
  for (const el of root.children) {
    el.removeAttribute(SLIDE)
    el.classList.remove(OFF, BREAK)
  }
}

// `#slide-3` -> 2; anything else -> null.
export function slideFromHash(hash, count) {
  const m = /^#slide-(\d+)$/.exec(hash || '')
  if (!m) return null
  const k = Number(m[1]) - 1
  return k >= 0 && k < count ? k : null
}

// A key press meant for a field, a radio group or a menu, not for the slides.
export function keyIsForField(target) {
  if (!target || typeof target.closest !== 'function') return false
  if (target.isContentEditable) return true
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="radiogroup"], [role="listbox"], [role="menu"]'))
}
