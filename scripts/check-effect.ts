import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import ts from 'typescript';

const tracked = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
if (tracked.status !== 0) throw new Error(tracked.stderr || 'Could not list project files');
const removed = [
  'tau' + 'ri', 'sve' + 'lte', 'car' + 'go', 'web' + 'kit2gtk', 'w' + 'ry', '\\b' + 'rus' + 't\\b',
];
const removedText = new RegExp(removed.join('|'), 'i');
const removedFile = new RegExp([...removed, '\\.rs$'].join('|'), 'i');
const violations: string[] = [];

const runners = /^(?:run(?:Promise|Sync)(?:Exit)?(?:With)?|runFork(?:With)?|runCallback(?:With)?)$/;
const entryRunners = new Map([
  ['src/main/index.ts', new Set(['runPromise', 'runPromiseExit'])],
  ['src/renderer/settings.ts', new Set(['runPromise'])],
  ['src/renderer/api.ts', new Set(['runPromise'])],
]);

const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); },
});
if (!config) throw new Error('Could not read tsconfig.json');
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const runtimeFiles = new Set(['src/main/appLive.ts', 'src/main/index.ts']);

const files = new Set([...tracked.stdout.split('\0').filter(Boolean),
  ...config.fileNames.map(file => relative('.', file).split(sep).join('/'))]);
for (const file of files) {
  if (removedFile.test(file)) violations.push(`${file} has a removed technology in its path`);
  const content = readFileSync(file, 'utf8');
  if (file !== 'bun.lock' && removedText.test(content)) violations.push(`${file} mentions a removed technology`);

  const source = program.getSourceFile(file);
  if (!source) continue;
  const test = file.endsWith('.test.ts');
  let runtimeCalls = 0;

  const fail = (node: ts.Node, message: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${file}:${line + 1} ${message}`);
  };

  function visit(node: ts.Node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) fail(node, 'Explicit any is forbidden');
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      let expression = node.expression;
      while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
      if ((ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression))
        && expression.type.kind === ts.SyntaxKind.UnknownKeyword) fail(node, 'Double cast through unknown');
    }
    if (!test && ts.isPropertyAccessExpression(node) && runners.test(node.name.text) && !entryRunners.get(file)?.has(node.name.text)) {
      fail(node, 'Effect runner outside an application entry');
    }
    if (!test && ts.isCallExpression(node)) {
      // The return type identifies the constructor and factory even through import or local aliases.
      const symbol = checker.getTypeAtLocation(node).symbol;
      if (symbol?.name === 'ManagedRuntime' && symbol.declarations?.some(declaration =>
        declaration.getSourceFile().fileName.endsWith('/effect/dist/ManagedRuntime.d.ts'))) {
        if (!runtimeFiles.has(file) || ++runtimeCalls > 1) fail(node, 'Unexpected managed runtime');
      }
    }
    if (!test && ts.isTryStatement(node) && (file.startsWith('src/main/') || file.startsWith('src/shared/'))
      && file !== 'src/shared/packing.ts' && file !== 'src/shared/quantity.ts') fail(node, 'Use a typed Effect failure at the boundary');
    ts.forEachChild(node, visit);
  }

  visit(source);
}

if (violations.length) {
  console.error(violations.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Type assertions, Effect runners, and tracked file checks passed.');
}
