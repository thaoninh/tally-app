import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every .ts/.tsx file under src, tests left out. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('no browser pop-ups', () => {
  it('uses the in-app dialogs (Feedback.tsx), never window.confirm / prompt / alert', () => {
    // They return false/null in in-app browsers, installed apps and automated browsers, so four
    // buttons silently did nothing (QA 2026-12-17).
    const offenders = sourceFiles(join(process.cwd(), 'src')).filter((file) => {
      // Comments may name them (Feedback.tsx explains why they're gone).
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      return /window\.(confirm|prompt|alert)\b|(^|[^.\w])(confirm|prompt|alert)\s*\(\s*[`'"]/m.test(code);
    });
    expect(offenders).toEqual([]);
  });
});
