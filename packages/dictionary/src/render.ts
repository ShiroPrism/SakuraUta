import type { GlossaryEntry, StructuredContentNode } from './types.js';

/**
 * Renders `GlossaryEntry[]` into a small, sandboxed-safe HTML string.
 *
 * This is intentionally an allowlist renderer, not a general sanitizer: only
 * tags/attributes we explicitly recognize survive. Combined with rendering
 * the result inside a `sandboxed <iframe srcdoc>` (see the desktop renderer
 * component), this keeps untrusted dictionary content isolated from the
 * host application even if the allowlist were imperfect.
 */

const ALLOWED_TAGS = new Set([
  'span',
  'div',
  'ruby',
  'rt',
  'rp',
  'br',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'img',
  'a',
  'b',
  'i',
  'em',
  'strong',
  'small',
  'sub',
  'sup',
  'u',
  's',
  'p'
]);

/** Attributes we ever copy from a structured-content node. Values are further sanitized per-attribute below. */
const ALLOWED_ATTRIBUTES = new Set(['lang', 'style', 'colspan', 'rowspan', 'title', 'alt']);

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttribute(value: string): string {
  return escapeHtml(value);
}

/** Very small CSS-value guard: strips anything that could break out of the `style="..."` attribute or load remote content. */
function sanitizeStyleValue(value: string): string {
  if (/url\s*\(/i.test(value) || /expression\s*\(/i.test(value) || /javascript:/i.test(value)) {
    return '';
  }
  return value.replace(/"/g, '');
}

function sanitizeHref(value: string): string | null {
  // Only allow same-dictionary anchor-style references; drop everything else
  // (http(s) links, javascript:, data:, file:, etc.) since this content is
  // rendered in an isolated sandbox with no navigation capability anyway.
  if (value.startsWith('?') || value.startsWith('#')) return value;
  return null;
}

function renderNode(node: StructuredContentNode): string {
  if (typeof node === 'string') {
    return escapeHtml(node);
  }
  const tag = ALLOWED_TAGS.has(node.tag) ? node.tag : 'span';
  const attributeParts: string[] = [];
  if (node.styleClass) {
    // Yomitan convention: dictionary `styles.css` targets `[data-sc-class="..."]`
    // selectors, so the semantic class must be emitted as this attribute —
    // a `class=` attribute would never match the shipped stylesheet.
    attributeParts.push(`data-sc-class="${escapeAttribute(node.styleClass.replace(/[^a-zA-Z0-9_-]/g, ''))}"`);
  }
  if (node.attributes) {
    for (const [key, rawValue] of Object.entries(node.attributes)) {
      if (rawValue === undefined) continue;
      if (key === 'href') {
        const href = sanitizeHref(String(rawValue));
        if (href) attributeParts.push(`href="${escapeAttribute(href)}"`);
        continue;
      }
      if (key === 'src') {
        // Images inside dictionary archives are not currently extracted to
        // disk/served; drop src entirely rather than risk a remote/foreign
        // reference being rendered inside the sandbox.
        continue;
      }
      if (!ALLOWED_ATTRIBUTES.has(key)) continue;
      const value = key === 'style' ? sanitizeStyleValue(String(rawValue)) : String(rawValue);
      if (!value) continue;
      attributeParts.push(`${key}="${escapeAttribute(value)}"`);
    }
  }
  const attrs = attributeParts.length > 0 ? ` ${attributeParts.join(' ')}` : '';
  const content = node.content
    ? Array.isArray(node.content)
      ? node.content.map(renderNode).join('')
      : renderNode(node.content)
    : '';
  if (tag === 'br' || tag === 'img') {
    return `<${tag}${attrs} />`;
  }
  return `<${tag}${attrs}>${content}</${tag}>`;
}

/** Renders a full glossary array (all entries of one dictionary result) to an HTML fragment string. */
export function renderGlossaryToHtml(glossary: GlossaryEntry[]): string {
  return glossary
    .map((entry) => {
      switch (entry.type) {
        case 'text':
          return `<p>${escapeHtml(entry.text)}</p>`;
        case 'structured-content':
          return renderNode(entry.content);
        case 'image':
          return `<p class="yomitan-image-placeholder">[image: ${escapeHtml(entry.description ?? entry.path)}]</p>`;
        case 'unknown':
        default:
          return '';
      }
    })
    .join('\n');
}

/**
 * Wraps rendered glossary HTML + a dictionary's own `styles.css` (if any)
 * into a self-contained HTML document suitable for a sandboxed
 * `<iframe sandbox="allow-same-origin" srcdoc="...">`. No scripts, no
 * external resource loading, no `allow-scripts`/`allow-top-navigation`.
 *
 * Base typography is set explicitly (iframes do not inherit the host page's
 * font). The document stays on a light "paper" surface in both themes:
 * dictionary stylesheets are authored for light backgrounds (named colors
 * like darkgreen, Yellow badges), so dark-theming the frame would break them.
 */
export function buildSandboxedGlossaryDocument(html: string, stylesCss: string | null): string {
  const css = stylesCss ? escapeStyleBlock(stylesCss) : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html { color-scheme: light; }
body {
  margin: 0;
  padding: 10px 12px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  font-size: 13px;
  line-height: 1.65;
  color: #27272A;
  background: #FBFBFC;
  word-break: break-word;
}
img { display: none; }
* { max-width: 100%; }
/* Dark adaptation: the host page toggles .ok-dict-dark on <html> via
   same-origin contentDocument access. Dictionary CSS stays untouched —
   a root-level filter flips the light-authored palette while
   hue-rotate(180deg) keeps hues roughly stable (darkgreen examples →
   light green, Yellow badges → dark olive, etc.). Deliberately generic:
   no per-dictionary maintenance. Targeted overrides can be appended
   later, but any color set under this filter must be pre-inverted. */
html.ok-dict-dark { filter: invert(1) hue-rotate(180deg); }
html.ok-dict-dark img { filter: invert(1) hue-rotate(180deg); }
${css}
</style></head><body>${html}</body></html>`;
}

function escapeStyleBlock(css: string): string {
  // A dictionary's styles.css is plain CSS text, but guard against a
  // maliciously crafted file trying to close the <style> tag early.
  return css.replace(/<\/style>/gi, '');
}
