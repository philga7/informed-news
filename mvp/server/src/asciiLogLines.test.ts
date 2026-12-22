import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * NEWS-253: under `node --test`, the parent reads a child's stdout as a stream of
 * length-prefixed messages. A `console.log` that lands right behind a message is
 * read as the next one's header: its third byte is the top byte of a signed
 * 32-bit length. A non-ASCII byte there makes the length negative and the whole
 * test file fails with "Unable to deserialize cloned data".
 */
const WHY =
  'A server log line must start with plain ASCII (no emoji, dash or other non-ASCII character in the ' +
  "first three characters): otherwise it can break `node --test`'s reading of a test file's output " +
  '("Unable to deserialize cloned data", NEWS-253). A string that starts with an emoji is reported ' +
  'even where it is not logged, in case it reaches a log another way.';

const LOG_NAMES = new Set(['log', 'info', 'warn', 'error', 'debug', 'trace', 'out', 'err']);
const NON_ASCII = /[^\x00-\x7f]/;

function badStart(text: string): boolean {
  return NON_ASCII.test(text.slice(0, 3)) || /^\s*[^\x00-\x7f]/.test(text);
}

function isLogCall(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return LOG_NAMES.has(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const owner = callee.expression.getText();
  if (owner === 'console') return true;
  if (callee.name.text === 'write') return owner === 'process.stdout' || owner === 'process.stderr';
  return LOG_NAMES.has(callee.name.text);
}

/** The texts an expression can start a line with, as far as the source shows them. */
function starts(node: ts.Expression, consts: Map<string, ts.Expression>): string[] {
  const next = (child: ts.Expression) => starts(child, consts);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    const head = node.head.text;
    if (head.trim()) return [head];
    const span = node.templateSpans[0]!;
    // A value only known at run time says nothing about how the line starts.
    return next(span.expression).map((text) => head + text + span.literal.text);
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return next(node.expression);
  if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) return next(node.left);
    return [...next(node.left), ...next(node.right)];
  }
  if (ts.isIdentifier(node)) {
    const value = consts.get(node.text);
    // Drop the name while following it, so a self-reference cannot loop.
    if (value) return starts(value, new Map([...consts].filter(([name]) => name !== node.text)));
  }
  return [];
}

/** `file:line` of every log line in `sources` (file name to code) that starts with non-ASCII. */
function findBadLogLines(sources: Record<string, string>): string[] {
  const files = Object.entries(sources).map(([name, code]) =>
    ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true),
  );
  const exported = new Map<string, ts.Expression>();
  const calls: { call: ts.CallExpression; local: Map<string, ts.Expression> }[] = [];
  const found = new Set<string>();
  const report = (node: ts.Node) => {
    const file = node.getSourceFile();
    found.add(`${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
  };
  const visit = (node: ts.Node, local: Map<string, ts.Expression>): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const flags = ts.getCombinedModifierFlags(node);
      if (ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const) {
        local.set(node.name.text, node.initializer);
        if (flags & ts.ModifierFlags.Export) exported.set(node.name.text, node.initializer);
      }
    }
    if (ts.isCallExpression(node) && isLogCall(node.expression)) calls.push({ call: node, local });
    // An emoji at the start of any string is reported, however it later reaches a log.
    // The copyright and trademark signs count as pictographs too, but they are ordinary text.
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) && /^\s*(?![©®™])\p{Extended_Pictographic}/u.test(node.text)) {
      report(node);
    }
    ts.forEachChild(node, (child) => visit(child, local));
  };
  for (const file of files) visit(file, new Map());
  for (const { call, local } of calls) {
    const consts = new Map([...exported, ...local]);
    for (const arg of call.arguments) {
      const texts = starts(arg, consts);
      if (texts.some(badStart)) report(arg);
      // Only a blank first argument lets the next one start the line.
      if (!texts.length || texts.some((text) => text.trim())) break;
    }
  }
  return [...found];
}

test('NEWS-253 the guard catches each way of writing a non-ASCII log line', () => {
  const bad: Record<string, string> = {
    plain: "console.log('✅ ready');",
    multiLine: "console.warn(\n  '⚠️  not configured',\n);",
    template: 'console.error(`❌ failed: ${message}`);',
    escape: "console.log('\\u2705 ready');",
    leadingSpace: "console.log('\\n  ✅ ready');",
    otherNonAscii: "console.log('— done');",
    thirdCharacter: "console.log('a — b');",
    stdout: "process.stdout.write('é ready\\n');",
    stderr: "process.stderr.write(`… waiting ${n}`);",
    injected: "const warn = options.warn; warn('• item');",
    method: "io.err('→ next');",
    constant: "const WARNING = '— degraded'; console.warn(WARNING);",
    branches: "console.log(ok ? 'ready' : '✗ not ready');",
    concatenated: "console.log('• ' + name);",
    inTemplate: "console.log(`${'→'} ${name}`);",
    blankFirst: "console.log('', '— done');",
    emojiElsewhere: "export const BANNER = '🚀 started';",
  };
  for (const [name, code] of Object.entries(bad)) {
    assert.equal(findBadLogLines({ [name]: code }).length, 1, `missed: ${name}`);
  }
  const fine = [
    "console.log('Ready — listening');",
    'console.log(`Story ${id}: ${title} — ${note}`);',
    "console.error('Read failed:', '— none');",
    "const label = names.join(' — ');",
    'console.log(`${agent} — 3 due`);',
    "const P = 'Ingest'; console.log(`${P} — off`);",
    "const credit = '© OpenStreetMap contributors';",
  ].join('\n');
  assert.deepEqual(findBadLogLines({ fine }), []);

  // A constant means the one in its own file, or else an exported one.
  const call = 'console.warn(MSG);';
  assert.deepEqual(findBadLogLines({ a: `const MSG = '— off'; ${call}`, b: "const MSG = 'ok';" }), ['a:1']);
  assert.deepEqual(findBadLogLines({ a: `const MSG = 'ok'; ${call}`, b: "const MSG = '— off';" }), []);
  assert.deepEqual(findBadLogLines({ a: call, b: "export const MSG = '— off';" }), ['a:1']);
});

test('NEWS-253 no server log line starts with an emoji or other non-ASCII character', () => {
  const src = path.dirname(fileURLToPath(import.meta.url));
  const names = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
  );
  assert.ok(names.length > 50, `expected the server sources under ${src}`);
  const sources = Object.fromEntries(names.map((name) => [name, readFileSync(path.join(src, name), 'utf8')]));
  assert.deepEqual(findBadLogLines(sources), [], WHY);
});
