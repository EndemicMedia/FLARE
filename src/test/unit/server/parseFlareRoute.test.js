import { expect } from 'chai';
import axios from 'axios';
import { createApp } from '../../../server/createApp.js';
import { createMockContext } from '../../helpers/createMockContext.js';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;

describe('POST /parse-flare route', () => {
  let server;
  let baseUrl;

  before((done) => {
    server = createApp(createMockContext().context).listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      done();
    });
  });

  after((done) => {
    server.close(done);
  });

  it('should return success:true with parsed object for a valid command', async () => {
    const res = await axios.post(`${baseUrl}/parse-flare`, {
      command: '{ flare model:openai `Hello world` }'
    });

    expect(res.status).to.equal(HTTP_OK);
    expect(res.data.success).to.be.true;
    expect(res.data.parsed).to.be.an('object');
    expect(res.data.parsed.model).to.deep.equal(['openai']);
    expect(res.data.parsed.postProcessing).to.be.an('array');
    expect(res.data.command).to.equal('{ flare model:openai `Hello world` }');
  });

  it('should return success:true with multiple models parsed correctly', async () => {
    const res = await axios.post(`${baseUrl}/parse-flare`, {
      command: '{ flare model:openai,mistral temp:0.7 vote `Compare these` }'
    });

    expect(res.status).to.equal(HTTP_OK);
    expect(res.data.success).to.be.true;
    expect(res.data.parsed.model).to.deep.equal(['openai', 'mistral']);
    expect(res.data.parsed.temp).to.equal(0.7);
    expect(res.data.parsed.postProcessing).to.include('vote');
  });

  it('should return 400 when body has no command property', async () => {
    try {
      await axios.post(`${baseUrl}/parse-flare`, {});
      throw new Error('Expected request to fail with 400');
    } catch (err) {
      expect(err.response.status).to.equal(HTTP_BAD_REQUEST);
      expect(err.response.data.success).to.be.false;
      expect(err.response.data.error).to.be.a('string').with.length.greaterThan(0);
    }
  });

  it('should return 400 when command is an empty string', async () => {
    try {
      await axios.post(`${baseUrl}/parse-flare`, { command: '' });
      throw new Error('Expected request to fail with 400');
    } catch (err) {
      expect(err.response.status).to.equal(HTTP_BAD_REQUEST);
      expect(err.response.data.success).to.be.false;
    }
  });

  it('should return 400 when command is whitespace only', async () => {
    try {
      await axios.post(`${baseUrl}/parse-flare`, { command: '   ' });
      throw new Error('Expected request to fail with 400');
    } catch (err) {
      expect(err.response.status).to.equal(HTTP_BAD_REQUEST);
      expect(err.response.data.success).to.be.false;
    }
  });

  it('should return 400 with error message for invalid FLARE syntax', async () => {
    try {
      await axios.post(`${baseUrl}/parse-flare`, {
        command: 'this is not valid flare syntax'
      });
      throw new Error('Expected request to fail with 400');
    } catch (err) {
      expect(err.response.status).to.equal(HTTP_BAD_REQUEST);
      expect(err.response.data.success).to.be.false;
      expect(err.response.data.error).to.be.a('string').with.length.greaterThan(0);
    }
  });
});
