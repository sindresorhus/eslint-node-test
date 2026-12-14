# prefer-equality-assertion

📝 Prefer an equality assertion over a truthiness assertion on a comparison.

💼 This rule is enabled in the following [configs](https://github.com/sindresorhus/eslint-node-test#preset-configs): ✅ `recommended`, ☑️ `unopinionated`.

🔧💡 This rule is automatically fixable by the [`--fix` CLI option](https://eslint.org/docs/latest/user-guide/command-line-interface#--fix) and manually fixable by [editor suggestions](https://eslint.org/docs/latest/use/core-concepts#rule-suggestions).

<!-- end auto-generated rule header -->
<!-- Do not manually modify this header. Run: `npm run fix:eslint-docs` -->

Asserting a comparison through a truthiness assertion (`assert(actual === expected)` or `assert.ok(actual === expected)`) throws away the diagnostic. On failure, Node only reports that the expression evaluated to a falsy value:

```text
AssertionError: The expression evaluated to a falsy value:

  assert.ok(actual === expected)
```

The dedicated equality assertion reports both values and a diff instead, which is far easier to debug.

This rule reports `assert()`/`assert.ok()` calls whose argument is an equality comparison and offers the dedicated assertion when eligible. Relational comparisons (`<`, `>`, `<=`, `>=`) are not reported because `node:assert` has no equivalent assertion.

| Operator | Replacement |
|---|---|
| `===` | `strictEqual` |
| `!==` | `notStrictEqual` |
| `==` | `equal` |
| `!=` | `notEqual` |

Loose `==`/`!=` comparisons are not reported when using a strict assert API because `equal`/`notEqual` would behave strictly there and change the assertion semantics.

The rule skips presence checks such as `assert.ok(value !== undefined)`, `assert.ok(value !== null)`, and `assert.ok(value != null)`. The original failure message shows the expression that was checked.

For TypeScript files (`.ts`, `.mts`, `.cts`, `.tsx`) and checked JavaScript files, the rule checks comparisons of non-boolean literals, ordinary call results, awaited values, and unshadowed `undefined`. For example, it reports `assert.ok(readStatus() === 200)`. It also checks the final direct assertion statement of an inline test or hook callback, where no later statement can depend on narrowing. Eligible rewrites in these files are manual editor suggestions.

Other comparisons can act as type guards and are skipped by default. `assert.ok()` can narrow types based on the full comparison. The `@types/node` signature for `strictEqual` only narrows its first argument, and `notStrictEqual`, `equal`, and `notEqual` have no assertion signature.

```ts
import assert from 'node:assert/strict';

function f(x: unknown) {
	assert.ok(typeof x === 'string');
	x.toLowerCase(); // Rewriting the guard to `assert.strictEqual(typeof x, 'string')` would leave `x` as `unknown`.
}
```

JavaScript uses the TypeScript behavior when it has a leading `// @ts-check` or the ESLint parser supplies a TypeScript program with `checkJs` enabled. With a parser that supplies no TypeScript program, use `// @ts-check` to select this behavior.

A call with a message argument gets a rewrite only when the message is a known string, such as a string literal, template literal, or a binding that holds one. Node passes the operands to an equality assertion's lazy message callback. It also validates an explicit `undefined` or `null` message differently for truthiness and equality assertions.

The fix is skipped (the problem is still reported) when the rewrite could not preserve the code: a comparison wrapped in extra parentheses, a comparison containing a comment, a bare named import whose replacement would reference an unimported name, an operand that is visibly `NaN`, `-0` or `0`, where `===` and `Object.is` disagree, and a `==`/`!=` comparison with a visibly `NaN` operand, since `equal`/`notEqual` treat `NaN` as equal to itself (`a == NaN` is always false, while `equal(a, NaN)` passes when `a` is `NaN`). A binding that is never reassigned counts as the value it is initialized with (`const expected = 0` is a visible `0`). Other identifiers are left to the runtime, which is where the `Object.is` difference shows up.

## Options

### `checkPotentiallyNarrowingComparisons`

Default: `false`.

Set this to `true` to also report comparisons that may affect narrowing in TypeScript and checked JavaScript. Eligible suggestions warn that the rewrite may affect narrowing.

```js
export default {
	rules: {
		'node-test/prefer-equality-assertion': [
			'warn',
			{checkPotentiallyNarrowingComparisons: true}
		]
	}
};
```

## Examples

```js
import assert from 'node:assert';

// ❌
assert.ok(actual === expected);
assert(actual !== expected);
assert.ok(actual === expected, 'should match');

// ✅
assert.strictEqual(actual, expected);
assert.notStrictEqual(actual, expected);
assert.strictEqual(actual, expected, 'should match');
```
