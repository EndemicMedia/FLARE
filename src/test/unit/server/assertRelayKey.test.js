import { expect } from 'chai';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { assertRelayKey } from '../../../server/assertRelayKey.js';

describe('relay key check', () => {
  it('accepts a configured key', () => {
    expect(() => assertRelayKey({ RELAY_API_KEY: 'rk_test' })).to.not.throw();
  });

  it('stops the server with a clear message when the key is missing', function () {
    this.timeout(15000);
    const env = { ...process.env };
    delete env.RELAY_API_KEY;
    const server = fileURLToPath(new URL('../../../server.js', import.meta.url));

    const run = spawnSync(process.execPath, [server], { env, encoding: 'utf8', timeout: 10000 });

    expect(run.status).to.equal(1);
    expect(run.stderr).to.include('RELAY_API_KEY is not set');
  });
});
