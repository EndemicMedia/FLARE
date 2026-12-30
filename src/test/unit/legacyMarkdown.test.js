import { expect } from 'chai';
import { readFileSync } from 'node:fs';

const PAGES = ['simple-routing/index.html', 'Slopcaster/js/modules/ui.js', 'llm-comparison-tool/index.html'];

describe('markdown on the legacy pages', () => {
  for (const page of PAGES) {
    it(`${page} never lets model output load a resource`, () => {
      const source = readFileSync(new URL(`../../../${page}`, import.meta.url), 'utf8');
      const calls = source.split('\n').filter((line) => line.includes('DOMPurify.sanitize('));
      expect(calls).to.not.be.empty;
      for (const call of calls) {
        expect(call).to.match(/FORBID_TAGS: \[[^\]]*'img'/);
        expect(call).to.match(/FORBID_ATTR: \[[^\]]*'src', 'srcset'/);
      }
    });
  }
});
