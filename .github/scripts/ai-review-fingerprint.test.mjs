/*
 * Regression test for ai-review.yml's diff-check fingerprint (#1158 review,
 * codex): plain `git diff` only prints "Binary files a/x and b/x differ" for
 * a binary file, with no content identifier, so two different binary
 * revisions of the same file hash identically and the second one silently
 * skips re-review. `--binary` embeds the actual content in the diff, so
 * distinct revisions must fingerprint distinctly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

// Mirrors the diff-check step's pipeline exactly (minus the final `-$PR_NUMBER`
// prefix, irrelevant here), parameterized on whether --binary is passed.
function fingerprint(cwd, base, head, { binary }) {
  const diffArgs = ['diff', '--no-color', '--no-ext-diff', ...(binary ? ['--binary'] : []), base, head];
  const diff = git(cwd, ...diffArgs);
  const filtered = diff.split('\n').filter((line) => !line.startsWith('index ')).join('\n');
  return createHash('sha256').update(filtered).digest('hex').slice(0, 16);
}

test('two distinct binary revisions fingerprint identically without --binary, distinctly with it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-review-fingerprint-'));
  try {
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.email', 'test@example.com');
    git(dir, 'config', 'user.name', 'test');

    writeFileSync(join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = git(dir, 'rev-parse', 'HEAD').trim();

    writeFileSync(join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01]));
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'revision A');
    const headA = git(dir, 'rev-parse', 'HEAD').trim();

    git(dir, 'checkout', '-q', base);
    writeFileSync(join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x02]));
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'revision B');
    const headB = git(dir, 'rev-parse', 'HEAD').trim();

    const withoutBinary = {
      a: fingerprint(dir, base, headA, { binary: false }),
      b: fingerprint(dir, base, headB, { binary: false }),
    };
    const withBinary = {
      a: fingerprint(dir, base, headA, { binary: true }),
      b: fingerprint(dir, base, headB, { binary: true }),
    };

    // Sanity check: reproduces the reported bug on the un-fixed pipeline.
    assert.equal(withoutBinary.a, withoutBinary.b);
    // The fix: --binary must distinguish the two revisions.
    assert.notEqual(withBinary.a, withBinary.b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
