#!/usr/bin/env node
/**
 * pantheon-port CLI entry point.
 *
 * @module bin/port
 */

import { run } from '../src/cli.mjs';

const { exitCode, stdout, stderr } = run(process.argv.slice(2));

if (stdout) process.stdout.write(stdout);
if (stderr) process.stderr.write(stderr);
process.exitCode = exitCode;
