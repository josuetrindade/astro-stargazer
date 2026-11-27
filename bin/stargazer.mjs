#!/usr/bin/env node
import { runCli } from '../dist/cli.js';

runCli(process.argv.slice(2)).catch((err) => {
  console.error('[stargazer] Fatal error:', err);
  process.exit(1);
});
