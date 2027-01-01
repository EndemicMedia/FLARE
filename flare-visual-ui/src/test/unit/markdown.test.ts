import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../../utils/markdown';
import { typeset } from '../../utils/math';

const dom = (source: string) => {
  const el = document.createElement('div');
  el.innerHTML = renderMarkdown(source);
  return el;
};

describe('renderMarkdown', () => {
  it('renders the usual parts of an answer', () => {
    const el = dom('# Title\n\n**bold** and `code`\nnext line\n\n- a\n- b\n\n| x |\n|---|\n| 1 |\n\n```js\n<b>\n```');
    expect(el.querySelector('h1')?.textContent).toBe('Title');
    expect(el.querySelector('strong')?.textContent).toBe('bold');
    expect(el.querySelectorAll('li')).toHaveLength(2);
    expect(el.querySelector('td')?.textContent).toBe('1');
    expect(el.querySelector('br')).not.toBeNull();
    expect(el.querySelector('pre')?.textContent).toContain('<b>');
  });

  it('shows raw HTML as text and creates no element from it', () => {
    const hostile = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>';
    const el = dom(hostile);
    expect(el.querySelector('img, script')).toBeNull();
    expect(el.textContent?.trim()).toBe(hostile);
  });

  it('keeps TeX as written', () => {
    const inline = 'at least \\(\\lceil m/2\\rceil\\) keys and \\(a_1 + b_2\\)';
    expect(dom(inline).textContent?.trim()).toBe(inline);
    const block = '\\[\nx_i\n= y_j\n\\]';
    expect(dom(block).textContent?.trim()).toBe(block);
    expect(dom('$$a_1 * b_2 * c$$').textContent?.trim()).toBe('$$a_1 * b_2 * c$$');
    expect(dom(block).querySelector('h1, h2, em')).toBeNull();
    expect(dom('`\\(x\\)`').querySelector('code')?.textContent).toBe('\\(x\\)');
    expect(dom('\\(<img src=x>\\)').querySelector('img')).toBeNull();
  });

  const math = (source: string) => {
    const el = document.createElement('div');
    el.innerHTML = typeset(renderMarkdown(source));
    return el;
  };

  it('typesets TeX, inline and on its own line', () => {
    const el = math('so \\(x^2\\) and\n\n$$\\frac{a}{b}$$\n\n\\[y\\]');
    expect(el.querySelectorAll('.katex')).toHaveLength(3);
    expect(el.querySelectorAll('.katex-display')).toHaveLength(2);
  });

  it('does not take single dollars, code or invalid TeX for math', () => {
    expect(math('from $5 to $10, `\\(x\\)`').querySelector('.katex')).toBeNull();
    expect(math('\\(\\frac{\\)').textContent?.trim()).toBe('\\(\\frac{\\)');
  });

  it('does not take price ranges for math', () => {
    for (const text of ['$$ Italian, $$$ French', '$$$ a $$ b $$$', '$$ to $$$, $$$$ at most'])
      expect(math(text).querySelector('.katex'), text).toBeNull();
    expect(math('$$\\text{if $x$}$$').querySelectorAll('.katex').length).toBeGreaterThan(0);
  });

  it('lets a formula create no link, image or attribute of its own', () => {
    const el = math(
      '\\(\\href{javascript:alert(1)}{x} \\includegraphics{https://t.example/p.png} \\htmlData{x=1}{y}\\) \\(<img src=x>\\)'
    );
    expect(el.querySelector('a, img, [data-x]')).toBeNull();
    expect(renderMarkdown('<span data-math="inline" data-x="1">a</span>')).not.toContain('<span');
  });

  it('loads no remote images', () => {
    expect(dom('![x](https://tracker.example/p.png)').querySelector('img')).toBeNull();
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative'])('drops the link target %s', (href) => {
    expect(dom(`[go](${href})`).querySelector('a')?.getAttribute('href') ?? null).toBeNull();
  });

  it('opens web links in a new tab without a referrer', () => {
    const link = dom('[go](https://example.com)').querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://example.com');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});

describe('price marks are not math', () => {
  it.each([
    'Cheap places are $$, expensive ones are $$.',
    'Lunch is $$ for mains and $$ for wine.',
    'Mid range ($$) or splurge ($$) today.',
    '$$ = moderate, $$ = also moderate',
    'Rates: $$/night, then $$/week.',
    'Choose $$ or $$.',
    'Expect $$ for food + $$ for drinks',
    '$$ for groups (15+ people), $$ otherwise',
    'Tom pays $$ for A_1 and $$ more',
    '$$ | $$',
    "Between '$$' and '$$' a head",
    '**$$**, then **$$**',
  ])('%s', (text) => {
    expect(renderMarkdown(text)).not.toContain('data-math');
  });

  it.each(['$$x$$', 'so $$ E = mc^2 $$ holds', 'and $$a - b$$ too', 'then $$n!$$', '$$\na b\n$$',
    '$$f(x) dx$$', '$$a ≤ b$$', '$$√x$$', '$$sin x$$', '$$ a - b $$', '$$ x $$', '$$ a × b $$', '$$ \\text{rate of change} $$'])('keeps %s', (text) => {
    expect(renderMarkdown(text)).toContain('data-math');
  });
});
