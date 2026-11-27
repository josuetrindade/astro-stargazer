import { startStargazer, buildStargazer, initStargazer, scaffoldStory } from './index.js';

function parseArgs(argv: string[]) {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

function printHelp() {
  console.log(`
  ★ ASTRO STARGAZER v2.0

  Usage:
    npx stargazer [dev] [--port 4333] [--host 127.0.0.1] [--base /stargazer]
    npx stargazer build [--out dist-stargazer] [--base /]
    npx stargazer init [--root .]
    npx stargazer new <path/to/Component.astro> [--root .]
`);
}

export async function runCli(argv: string[]) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || flags.h) {
    printHelp();
    return;
  }

  const cmd = positionals[0] && ['dev', 'build', 'init', 'new'].includes(positionals[0])
    ? positionals[0]
    : 'dev';

  const root = typeof flags.root === 'string' ? flags.root : process.cwd();

  if (cmd === 'init') {
    const res = await initStargazer({ root, yes: Boolean(flags.yes || flags.y) });
    console.log('\n  ★ Stargazer v2 initialized!');
    if (res.createdFiles.length > 0) {
      for (const f of res.createdFiles) console.log(`    + Created ${f}`);
    } else {
      console.log('    • stargazer/Canvas.astro and stargazer.config.ts already exist.');
    }
    console.log('  Next: run `npx stargazer` to launch the isolated workshop.\n');
    return;
  }

  if (cmd === 'new') {
    const target = positionals[1];
    if (!target) {
      console.error('Missing component path. Example: npx stargazer new src/components/Card.astro');
      process.exitCode = 1;
      return;
    }
    const res = await scaffoldStory(target, { root });
    console.log(`  + Created story: ${res.storyPath}`);
    return;
  }

  if (cmd === 'build') {
    const base = typeof flags.base === 'string' ? flags.base : '/';
    const outDir = typeof flags.out === 'string' ? flags.out : undefined;
    const res = await buildStargazer({ root, base, outDir });
    console.log(
      `\n  ★ Stargazer static workshop built (${res.registry.stories.length} stories, ${res.registry.zeroProps.length} auto components) -> ${res.outDir}\n`
    );
    return;
  }

  const port = typeof flags.port === 'string' ? Number(flags.port) : 4333;
  const host = typeof flags.host === 'string' ? flags.host : '127.0.0.1';
  const base = typeof flags.base === 'string' ? flags.base : undefined;

  const { basePath, registry } = await startStargazer({ root, port, host, base });
  const displayBase = basePath === '/' ? '/' : `${basePath}/`;
  console.log(
    `\n  ★ Stargazer v2 workshop running -> http://${host}:${port}${displayBase}`
  );
  console.log(
    `    Stories: ${registry.stories.length} | Zero-Prop Auto: ${registry.zeroProps.length} | Needs Story: ${registry.needsStory.length}\n`
  );
}
