import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {Linter} from 'eslint';
import {getTester, parsers} from './utils/test.js';

const {ruleId, rule, test} = getTester(import.meta);

const withAssert = code => `import assert from 'node:assert';\n${code}`;
const withStrictAssert = code => `import assert from 'node:assert/strict';\n${code}`;
const withNamedImport = (methods, code) => `import {${methods}} from 'node:assert';\n${code}`;
const withNamedStrictImport = (methods, code) => `import {${methods}} from 'node:assert/strict';\n${code}`;
const withTest = code => `import test from 'node:test';\n${code}`;
const typeScriptGuard = withStrictAssert('function lower(value: unknown) {\n\tassert.ok(typeof value === \'string\');\n\treturn value.toLowerCase();\n}');

test.snapshot({
	valid: [
		// Not an assert import — ignored
		'assert.ok(a === b);',

		// No comparison argument
		withAssert('assert.ok(value);'),
		withAssert('assert(value);'),

		// Logical/other operators — not an equality comparison
		withAssert('assert.ok(a && b);'),
		withAssert('assert.ok(a || b);'),

		// Relational comparisons have no `node:assert` equivalent
		withAssert('assert.ok(a > b);'),
		withAssert('assert.ok(a < b);'),
		withAssert('assert.ok(a >= b);'),
		withAssert('assert.ok(a <= b);'),

		// Already an equality assertion
		withAssert('assert.strictEqual(a, b);'),
		withAssert('assert.equal(a, b);'),

		// Negated comparison is not a bare comparison argument
		withAssert('assert.ok(!(a === b));'),

		// Loose comparisons in strict assert namespaces have no semantics-preserving equality assertion
		withStrictAssert('assert.ok(a == b);'),
		withNamedStrictImport('ok', 'ok(a != b);'),
		withAssert('assert.strict.ok(a == b);'),
		withAssert('assert.strict(a == b);'),
		withNamedImport('strict as strictAssert', 'strictAssert.ok(a != b);'),
		withNamedImport('strict as strictAssert', 'strictAssert(a == b);'),

		withAssert('assert.ok(actual !== null);'),
		withAssert('assert.ok(undefined !== readValue());'),
		withAssert('assert.ok(readValue() != void 0);'),
		{
			code: `// @ts-check\n${withTest('test(\'presence\', t => { t.assert.ok(readValue() !== undefined); });')}`,
			filename: 'file.js',
			options: [{checkPotentiallyNarrowingComparisons: true}],
		},
		{
			code: withStrictAssert('/** @param {unknown} value */\nfunction lower(value) { assert.ok(typeof value === \'string\'); return value.toLowerCase(); }'),
			filename: fileURLToPath(new URL('fixtures/check-js/inline.js', import.meta.url)),
			languageOptions: {
				parser: parsers.typescriptWithTypes,
				parserOptions: {tsconfigRootDir: fileURLToPath(new URL('fixtures/check-js/', import.meta.url))},
			},
		},

		// `.assert.ok` on a non-context object — not a test context, so not rewritten
		'import test from \'node:test\';\ntest(\'t\', () => { const db = makeDb(); db.assert.ok(a === b); });',

		// TypeScript comparisons can narrow types, so the rule skips this guard in each TypeScript extension.
		...[
			'file.ts',
			'file.mts',
			'file.cts',
			'file.tsx',
		].map(filename => ({
			code: typeScriptGuard,
			filename,
			languageOptions: {parser: parsers.typescript},
		})),
		{
			code: withAssert('assert.ok(x !== undefined);\nx.toLowerCase();'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('assert(x != null);'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('assert.ok(x == \'a\');'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: `// @ts-check\n${withStrictAssert('/** @param {string | undefined} value */\nfunction lower(value) { assert.ok(value !== undefined); return value.toLowerCase(); }')}`,
			filename: 'file.js',
		},
		{
			code: `// @ts-check\n${withStrictAssert('/** @param {unknown} value */\nfunction lower(value) {\n\tassert.ok(typeof value === \'string\');\n\treturn value.toLowerCase();\n}')}`,
			filename: 'file.js',
		},
		{
			code: withAssert('assert.ok(isString(value) === true);\nassert.ok(read?.() === \'ready\');\nassert.ok(result.kind === \'ready\');'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('function verify(undefined: string | number) { assert.ok(read() === undefined); }'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withTest('test(\'guard\', t => { t.assert.ok(result.value !== undefined); result.value.toUpperCase(); });'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
	],
	invalid: [
		// Bare assert
		withAssert('assert(a === b);'),

		// Assert.ok with each operator
		withAssert('assert.ok(a === b);'),
		withAssert('assert.ok(a !== b);'),
		withAssert('assert.ok(a == b);'),
		withAssert('assert.ok(a != b);'),

		// With a message argument — preserved
		withAssert('assert.ok(a === b, "should match");'),

		// Complex operands
		withAssert('assert.ok(foo() === bar.baz);'),
		withAssert('assert.ok(left === right === third);'),

		// Named import
		withNamedImport('ok', 'ok(a === b);'),

		// T.assert.ok
		withTest('test(\'t\', t => { t.assert.ok(a === b); });'),

		// Strict assert namespaces with strict operators
		withAssert('assert.strict.ok(a === b);'),
		withAssert('assert.strict(a !== b);'),
		withNamedImport('strict as strictAssert', 'strictAssert.ok(a !== b);'),
		withNamedImport('strict as strictAssert', 'strictAssert(a === b);'),

		// Parenthesized comparison — reported without a fix
		withAssert('assert.ok((a === b));'),

		// Comment inside the comparison — reported without a fix
		withAssert('assert.ok(a === /* note */ b);'),

		// A TypeScript wrapper on the callee: the fix rewrites the callee inside the wrapper
		{
			code: withAssert('assert!(a === b);'),
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('assert.ok!(a === b);'),
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('(assert as any)(a === b);'),
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('(assert satisfies any)(a !== b);'),
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: withAssert('(<typeof assert>assert)(a === b);'),
			languageOptions: {parser: parsers.typescript},
		},
		// A bare named import cannot be rewritten to an unimported `strictEqual`, wrapper or not
		{
			code: withNamedImport('ok', 'ok!(a === b);'),
			languageOptions: {parser: parsers.typescript},
		},

		// TypeScript
		{
			code: withAssert('assert.ok((a as number) === b);'),
			languageOptions: {parser: parsers.typescript},
		},
		// TypeScript cast around the whole comparison — reported, but no fix (the parenthesized
		// comparison inside the cast would be mangled by the argument split)
		{
			code: withAssert('assert.ok((a === b) as boolean);'),
			languageOptions: {parser: parsers.typescript},
		},
		// `===` treats `0 === -0` as true and `NaN === NaN` as false, but `strictEqual` is `Object.is` (which differ on `NaN` and `±0`), so these are reported without a fix.
		withAssert('assert.ok(x === 0);'),
		withAssert('assert.ok(NaN === NaN);'),
		withAssert('assert.ok(x === -0);'),
		withAssert('assert.ok(x !== 0);'),
		withAssert('assert.ok(diff === -0.0);'),
		withAssert('assert.ok(diff === +0);'),
		// A signed non-zero literal is an ordinary number: `===` and `Object.is` agree on it, so the rewrite is safe. Only `±0` (and `NaN`) differ.
		withAssert('assert.ok(diff === -1);'),
		withAssert('assert.ok(diff === +5);'),
		withAssert('assert.ok(diff === -1.5);'),
		withAssert('assert.ok(diff === -0x10);'),
		withAssert('assert.ok(diff === - 1);'),
		withAssert('assert.ok(diff !== +1e3);'),
		// `equal`/`notEqual` treat `NaN` as equal to itself while `==`/`!=` do not, so the loose rewrite is only reported when a `NaN` operand is present.
		withAssert('assert.ok(NaN == NaN);'),
		withAssert('assert.ok(NaN != NaN);'),
		withAssert('assert.ok(Number("x") == NaN);'),
		withAssert('assert.ok(0 / 0 != NaN);'),
		// One `NaN` operand is enough: the other side may be `NaN` at runtime, where `a == NaN` is false but `equal(a, NaN)` passes.
		withAssert('assert.ok(a == NaN);'),
		withAssert('assert.ok(NaN != a);'),
		withAssert('assert.ok(value == Number(input));'),
		// A binding that is never reassigned is read through its initializer, like the literal it holds
		withAssert('const n = NaN;\nassert.ok(n == n);'),
		withAssert('const expected = 0;\nassert.ok(Math.round(-0.4) === expected);'),
		withAssert('const expected = -0;\nassert.ok(value !== expected);'),
		// A binding that is reassigned, destructured, or holds anything else is left to the runtime, and is fixed
		withAssert('let expected = 0;\nexpected = 1;\nassert.ok(value === expected);'),
		withAssert('const [expected] = [0];\nassert.ok(value === expected);'),
		withAssert('const expected = 1;\nassert.ok(value === expected);'),
		// `Number.NaN`, `Number.parseInt` and `Number.parseFloat` are read like their global counterparts
		withAssert('assert.ok(value !== Number.NaN);'),
		withAssert('assert.ok(value == Number.NaN);'),
		withAssert('assert.ok(Number.parseInt(input) === expected);'),
		withAssert('assert.ok(Number.parseFloat(input) != expected);'),
		// A computed member is left to the runtime, and is fixed
		withAssert('assert.ok(value === Number[key]);'),
		// A directive after the first statement does not opt the file into TypeScript checking.
		{
			code: withAssert('// @ts-check\nassert.ok(x !== expected);'),
			filename: 'file.js',
		},
		{
			code: withAssert('assert.ok(readStatus() === 200);\nassert.ok(getValue() !== \'empty\');\nassert.ok(await readTitle() === \'ready\');'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
		},
		{
			code: `// @ts-check\n${withTest('test(\'status\', t => { t.assert.ok(response.status === 200); });')}`,
			filename: 'file.js',
		},
		{
			code: typeScriptGuard,
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
			options: [{checkPotentiallyNarrowingComparisons: true}],
		},
		{
			code: `// @ts-check\n${withAssert('assert.ok(value !== expected);\nassert.ok(actual == expected);\nassert.ok(actual != expected);')}`,
			filename: 'file.js',
			options: [{checkPotentiallyNarrowingComparisons: true}],
		},
		{
			code: withAssert('assert.ok(value === 0);\nassert.ok(actual === /* note */ expected);'),
			filename: 'file.ts',
			languageOptions: {parser: parsers.typescript},
			options: [{checkPotentiallyNarrowingComparisons: true}],
		},
		{
			code: withAssert('assert.ok(x !== expected);'),
			filename: 'file.js',
			options: [{checkPotentiallyNarrowingComparisons: true}],
		},
		withAssert('assert.ok(actual === undefined);'),
		withAssert('function verify(undefined) { assert.ok(actual !== undefined); }'),
		withAssert('const message = (...values) => JSON.stringify(values);\nassert.ok(actual === expected, message);'),
		withAssert('assert.ok(actual === expected, ...messages);'),
		withAssert('assert.ok(actual === expected, undefined);\nassert.ok(actual === expected, null);'),
		withAssert('const message = \'Expected %s\';\nassert.ok(actual === expected, message, expected);'),
		{
			code: `// @ts-check\n${withAssert('assert.ok(readStatus() === 200, () => \'Unexpected response\');')}`,
			filename: 'file.js',
		},
	],
});

nodeTest('uses the virtual TypeScript filename and preserves narrowing', () => {
	const messages = new Linter().verify(typeScriptGuard, {
		files: ['**/*.ts'],
		languageOptions: {parser: parsers.typescript.implementation},
		plugins: {'rule-to-test': {rules: {[ruleId]: rule}}},
		rules: {[`rule-to-test/${ruleId}`]: 'error'},
	}, {filename: 'readme.md/0.ts', physicalFilename: 'readme.md'});

	assert.deepEqual(messages, []);
});
