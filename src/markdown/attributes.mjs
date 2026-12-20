// The attributes a `{.class #id key=val}` block in Markdown may set. Everything
// else is dropped: an event handler (`onclick=`), an address (`href=`, `src=`),
// and the Vue bindings `:name`, `@event` and `v-*`, which the site build would
// compile and run. Only exact names count, so a new one is a deliberate choice;
// add none that holds an address or a script. This list does not look at values:
// a `javascript:` address is refused because `href` and `src` are not on it, and
// in `[text](…)` and `![alt](…)` by markdown-it's own `validateLink`. Raw HTML in
// a page is not covered.
//
// markdown-it-attrs runs twice in a site build, VitePress's own instance first
// and mdbook's after it, and `tableAttrs` applies the block after a multimd
// table itself. All three have to use this list, or the block gets through.
export const ALLOWED_ATTRIBUTES = ['class', 'id', 'width', 'height', 'align', 'title', 'colspan', 'rowspan']

export const attrsOptions = { allowedAttributes: ALLOWED_ATTRIBUTES }
