#!/usr/bin/env node
import { Command } from 'commander';
import { initCommand } from './commands/init';
import { indexCommand } from './commands/index';
import { analyzeCommand } from './commands/analyze';
import { serveCommand } from './commands/serve';
import { calibrateCommand } from './commands/calibrate';

const program = new Command();

program
  .name('acie')
  .description('⚡ ACIE — Structural Blast Radius Engine for TypeScript/JavaScript Monorepos.')
  .version('2.0.0');

program.addCommand(initCommand);
program.addCommand(indexCommand);
program.addCommand(analyzeCommand);
program.addCommand(serveCommand);
program.addCommand(calibrateCommand);

program.parse(process.argv);
