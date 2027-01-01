/**
 * Math in rendered Markdown. Loaded only when an answer has some. The input is
 * already sanitized; KaTeX adds its own markup and, with `trust` off, no links,
 * images, classes or styles that the formula asks for.
 */
import katex from 'katex';
import 'katex/dist/katex.min.css';

export function typeset(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('span[data-math]').forEach((span) => {
    try {
      span.innerHTML = katex.renderToString(span.textContent!.slice(2, -2), {
        displayMode: span.getAttribute('data-math') === 'display',
        trust: false,
        strict: 'ignore',
        maxExpand: 1000,
        maxSize: 50,
      });
    } catch {
      // Not valid TeX: it stays as written.
    }
  });
  return template.innerHTML;
}
