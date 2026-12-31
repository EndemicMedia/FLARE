#!/usr/bin/env node
// START: flare command line entry
import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { runCli } from './cli/runCli.js';

const stop = new AbortController();
process.once('SIGINT', () => stop.abort(new Error('Interrupted')));

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  signal: stop.signal,
  readFile: (path) => (path === '-' ? text(process.stdin) : readFile(path, 'utf8'))
});
// END: flare command line entry
