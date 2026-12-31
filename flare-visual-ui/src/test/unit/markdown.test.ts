import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../../utils/markdown';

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
