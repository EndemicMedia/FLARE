import { expect } from 'chai';
import { processFlareResponse } from '../../../services/processFlareResponse.js';
import { createMockContext } from '../../helpers/createMockContext.js';

describe('processFlareResponse', () => {
  it('puts each result on its own command and keeps an unparsable one', async () => {
    const { context } = createMockContext((body) => `[${body.messages.at(-1).content}]`);
    const bad = '{ flare temp:9 `bad temperature` }';
    const text = `A: { flare model:auto \`one\` } B: ${bad} C: { flare model:auto \`two\` }`;

    const result = await processFlareResponse(text, context);

    expect(result).to.equal(`A: [one] B: ${bad} C: [two]`);
  });

  it('reports a failed command in place', async () => {
    const { context } = createMockContext(() => ({
      status: 403,
      data: { error: { code: 'origin_not_allowed', message: 'not allowed' } }
    }));

    const result = await processFlareResponse('{ flare model:auto `x` }', context);

    expect(result).to.include('[Error processing FLARE command:').and.include('not allowed');
  });

  it('keeps the recovery of all commands within the request limit', async () => {
    const { context } = createMockContext(() => ({
      status: 200,
      data: { choices: [{ message: { content: '' }, finish_reason: 'length' }] }
    }));
    const report = [];

    await processFlareResponse(
      '{ flare model:a `x` } { flare model:b `y` }',
      context,
      report,
      { maxTotalCalls: 3 }
    );

    const asks = report.reduce((sum, entry) => sum + (entry.cause.message.match(/(\d+) asks/)?.[1] ?? 1) * 1, 0);
    expect(asks).to.equal(3);
  });
});
