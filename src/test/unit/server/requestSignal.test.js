import { expect } from 'chai';
import { EventEmitter } from 'node:events';
import { requestSignal } from '../../../server/requestSignal.js';

const response = (writableEnded = false) => Object.assign(new EventEmitter(), { writableEnded });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('requestSignal', () => {
  it('aborts when the caller leaves before the answer', () => {
    const res = response();
    const signal = requestSignal(res);
    res.emit('close');
    expect(signal.aborted).to.be.true;
  });

  it('does not abort after the answer, and drops the timer', async () => {
    const res = response(true);
    const signal = requestSignal(res, [], 5);
    res.emit('close');
    await sleep(15);
    expect(signal.aborted).to.be.false;
  });

  it('follows a parent, also one already aborted, and lets go of it', () => {
    const parent = new AbortController();
    const res = response(true);
    const signal = requestSignal(res, [undefined, parent.signal]);
    res.emit('close');
    parent.abort('late');
    expect(signal.aborted).to.be.false;
    expect(requestSignal(response(), [parent.signal]).reason).to.equal('late');
  });

  it('times out with a TimeoutError', async () => {
    const signal = requestSignal(response(), [], 5);
    await sleep(15);
    expect(signal.reason.name).to.equal('TimeoutError');
  });
});
