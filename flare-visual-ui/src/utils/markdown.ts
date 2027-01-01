/**
 * Model output as HTML. Raw HTML in the answer is shown as text, and everything
 * that comes out of the renderer is sanitized against an allow list: no scripts,
 * styles, images or forms, so an answer can neither run code nor load anything.
 */
import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * TeX between `\(..\)`, `\[..\]` or `$$..$$` (never a single `$`). Markdown must not
 * eat its backslashes or read its `_` as emphasis: it is kept as written, in a
 * marked span that `typeset` (utils/math) turns into math once that has loaded.
 * Three or more `$` are a price range ("$$ to $$$"), not a delimiter.
 */
const MATH = /^(?:\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$(?!\$)(?:[^$]|\$(?!\$))+\$\$(?!\$))/;
const BLOCK_MATH = /^ {0,3}(?:\\\[[\s\S]*?\\\]|\$\$(?!\$)(?:[^$]|\$(?!\$))+\$\$(?!\$))[ \t]*(?:\n+|$)/;

const math = (name: string, level: 'block' | 'inline', rule: RegExp) => ({
  name,
  level,
  // Only inline: a block `start` would cut the paragraph before it and lose the space.
  ...(level === 'inline' ? { start: (source: string) => /\\\(|\\\[|\$\$/.exec(source)?.index } : {}),
  tokenizer(source: string, before: { raw: string }[]) {
    // The rest of a longer run of `$`, whose start was not a delimiter.
    if (source.startsWith('$$') && before.at(-1)?.raw.endsWith('$')) return undefined;
    const found = rule.exec(source);
    return found ? { type: name, raw: found[0], text: found[0].trim() } : undefined;
  },
  renderer: (token: { text?: string }) => {
    const text = token.text!;
    const display = text.startsWith('\\(') ? 'inline' : 'display';
    const span = `<span data-math="${display}">${escapeHtml(text)}</span>`;
    return level === 'block' ? `<p>${span}</p>` : span;
  },
});

const marked = new Marked({
  gfm: true,
  breaks: true,
  extensions: [math('mathBlock', 'block', BLOCK_MATH), math('mathInline', 'inline', MATH)],
  renderer: {
    html: ({ text }) => escapeHtml(text),
    // A remote image would tell its host that the answer was read.
    image: ({ href, text }) => escapeHtml(`![${text}](${href})`),
  },
});

const ALLOWED_TAGS = [
  'a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'li', 'ol', 'p', 'pre',
  'span', 'strong', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
];

const purify = DOMPurify(window);
purify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName !== 'A') return;
  node.setAttribute('target', '_blank');
  node.setAttribute('rel', 'noopener noreferrer nofollow');
});

export function renderMarkdown(source: string): string {
  const html = marked.parse(source, { async: false });
  return purify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['href', 'title', 'align', 'start', 'data-math'],
    ALLOW_DATA_ATTR: false,
    // Its value is a word, not a link: the link rule below must not drop it.
    ADD_URI_SAFE_ATTR: ['data-math'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  });
}
