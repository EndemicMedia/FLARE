import { readFile } from 'node:fs/promises';
import { expect } from 'chai';
import { parseFlare } from '../../../../packages/core/dist/index.js';

const page = await readFile(new URL('../../../../landing/index.html', import.meta.url), 'utf8');

describe('landing page', () => {
  it('shows only commands that parse', () => {
    const commands = page.match(/\{ flare [^\n]*?` \}/g);
    expect(commands).to.have.length.of.at.least(10);
    for (const command of commands) expect(() => parseFlare(command), command).not.to.throw();
  });

  it('links to the pages the deploy assembles', () => {
    for (const path of ['app', 'llm-comparison-tool', 'slopcaster', 'simple-routing']) {
      expect(page).to.include(`href="./${path}/"`);
    }
  });

  it('is self-contained and holds no key', () => {
    expect(page).not.to.match(/<script[^>]+src=|<link |<img /);
    expect(page).not.to.match(/\b(sk|rk|pk)_[A-Za-z0-9]{24,}/);
  });
});
