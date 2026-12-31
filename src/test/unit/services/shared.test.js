import { expect } from 'chai';
import { createModelCatalog } from '../../../services/createModelCatalog.js';
import { createRunLimiter } from '../../../services/createRunLimiter.js';
import { planDocument } from '../../../services/planDocument.js';
import { sumUsage } from '../../../services/sumUsage.js';
import { createLimiter } from '../../../../packages/core/dist/index.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('shared services', () => {
  it('createModelCatalog shares one fetch, and fetches again after it', async () => {
    let fetches = 0;
    const catalog = createModelCatalog({
      listModels: async () => { fetches++; await sleep(5); return ['m']; },
      listMediaModels: async () => { throw new Error('down'); }
    });
    await Promise.all([catalog.models(), catalog.models()]);
    expect(fetches).to.equal(1);
    await catalog.models();
    expect(fetches).to.equal(2);
    await catalog.mediaModels().then(() => expect.fail(), (error) => expect(error.message).to.equal('down'));
  });

  it('createRunLimiter keeps both its own and the shared limit', async () => {
    const shared = createLimiter(3);
    let active = 0;
    let peak = 0;
    const task = async () => { peak = Math.max(peak, ++active); await sleep(5); active--; };
    const one = createRunLimiter(shared, 2);
    await Promise.all(Array.from({ length: 6 }, () => one.run(task)));
    expect(peak).to.equal(2);
    const two = createRunLimiter(shared, 2);
    await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? one : two).run(task)));
    expect(peak).to.equal(3);
  });

  it('createRunLimiter drops a waiting task when its signal aborts', async () => {
    const limiter = createRunLimiter(createLimiter(1), 2);
    const controller = new AbortController();
    let started = 0;
    const first = limiter.run(async () => { started++; await sleep(10); });
    const second = limiter.run(async () => { started++; }, controller.signal);
    controller.abort(new Error('gone'));
    await second.then(() => expect.fail(), (error) => expect(error.message).to.equal('gone'));
    await first;
    await limiter.run(async () => { started++; });
    expect(started).to.equal(2);
  });

  it('planDocument costs each command and keeps why one may not run', () => {
    const plan = planDocument('{ flare model:a,b `x` } { flare temp:9 `y` }', 1);
    expect(plan.map((entry) => entry.error?.code)).to.deep.equal(['budget_exceeded', 'temperature_out_of_range']);
    expect(planDocument('nothing here')).to.deep.equal([]);
  });

  it('sumUsage ignores runs without usage', () => {
    expect(sumUsage([undefined, { calls: 2, tokens: 5 }, { calls: 1 }])).to.deep.equal(
      { calls: 3, tokens: 5, promptTokens: 0, completionTokens: 0 }
    );
  });
});
