import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every .tsx file under a folder. */
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

/** Names a file imports from the server-action files (`@/app/actions*`, `@/app/setup-actions`). */
function actionNames(code: string): string[] {
  return [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@\/app\/(?:actions[\w-]*|setup-actions)['"]/g)].flatMap((m) =>
    m[1]!
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n && !n.startsWith('type '))
      .map((n) => n.split(' as ').pop()!.trim()),
  );
}

describe('server actions called from the browser', () => {
  it('turn a dropped connection into { ok: false } (.catch(offline)) instead of blanking the page', () => {
    // QA 2026-12-17: with no connection, `await addCategory(...)` threw inside a transition, the
    // page was replaced by "This page didn't load" and what was typed was lost.
    const src = join(process.cwd(), 'src');
    const offenders: string[] = [];
    for (const file of [...tsxFiles(join(src, 'components')), ...tsxFiles(join(src, 'app'))]) {
      const code = readFileSync(file, 'utf8');
      for (const name of actionNames(code)) {
        // `x = await name(` whose call isn't followed by .catch( on the same statement.
        for (const m of code.matchAll(new RegExp(`=\\s*await\\s+${name}\\(`, 'g'))) {
          const rest = code.slice(m.index!, code.indexOf(';', m.index!) + 1);
          if (!rest.includes('.catch(')) offenders.push(`${file.slice(src.length + 1)}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
