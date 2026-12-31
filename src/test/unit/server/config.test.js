import { expect } from 'chai';
import { createServerConfig } from '../../../server/createServerConfig.js';
import { serverConfig } from '../../../server/globals.js';

describe('server configuration', () => {
  it('has the defaults of the language: 20 calls per command, 4 at a time', () => {
    expect(createServerConfig({})).to.include({
      maxCallsPerCommand: 20, concurrency: 4, maxCommandsPerDocument: 20, maxCallsPerRequest: 60
    });
  });

  it('takes limits, port and host from the environment', () => {
    const config = createServerConfig({ CONCURRENCY: '2', MAX_CALLS_PER_REQUEST: '7', PORT: '9', HOST: '0.0.0.0' });
    expect(config).to.include({ concurrency: 2, maxCallsPerRequest: 7, port: '9', host: '0.0.0.0' });
    expect(serverConfig.concurrency).to.equal(4);
  });

  it('refuses a value that is not a whole number above zero', () => {
    for (const value of ['0', '-1', '1.5', '1e3', 'x', '9999999999']) {
      expect(() => createServerConfig({ REQUEST_TIMEOUT_MS: value }), value).to.throw('REQUEST_TIMEOUT_MS');
    }
    expect(createServerConfig({ REQUEST_TIMEOUT_MS: '' }).requestTimeoutMs).to.equal(serverConfig.requestTimeoutMs);
  });
});
