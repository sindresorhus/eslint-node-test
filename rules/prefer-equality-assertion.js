import {
	resolveImports,
	parseSupportedAssertionCall,
	createContextTracker,
} from './utils/node-test.js';
import {
	isBooleanLiteral,
	isLiteral,
	isMemberExpression,
	isStringExpression,
	isUndefinedValue,
} from './ast/index.js';
import {
	isParenthesized,
	getParenthesizedRange,
	isUnshadowedGlobal,
	skipExpressionWrappers,
} from './utils/index.js';
import unwrapTypeScriptExpression from './utils/unwrap-typescript-expression.js';
import {getConstantInitializer} from './utils/is-primitive.js';

const MESSAGE_ID = 'prefer-equality-assertion';
const SUGGESTION_ID = 'prefer-equality-assertion/suggestion';
const NARROWING_SUGGESTION_ID = 'prefer-equality-assertion/narrowing-suggestion';

const messages = {
	[MESSAGE_ID]: 'Prefer `{{replacement}}` over `{{method}}` with a `{{operator}}` comparison for a clearer failure message.',
	[SUGGESTION_ID]: 'Replace with `{{replacement}}`.',
	[NARROWING_SUGGESTION_ID]: 'Replace with `{{replacement}}` (may affect type narrowing).',
};

// Comparison operators and the assertion that preserves their semantics.
const OPERATOR_TO_METHOD = new Map([
	['===', 'strictEqual'],
	['!==', 'notStrictEqual'],
	['==', 'equal'],
	['!=', 'notEqual'],
]);

const isStrictOperator = operator => operator === '===' || operator === '!==';

function isNullishOperand(node, context) {
	node = unwrapTypeScriptExpression(node);
	return node.type === 'Identifier'
		? isUnshadowedGlobal(node, 'undefined', context)
		: isLiteral(node, null) || isUndefinedValue(node);
}

function getComparisonReplacement({operator, left, right}, isStrict, context) {
	if (isStrict && !isStrictOperator(operator)) {
		return;
	}

	// A presence guard gives the failed expression more context than `notStrictEqual(value, undefined)` does.
	if ((operator === '!==' || operator === '!=') && (isNullishOperand(left, context) || isNullishOperand(right, context))) {
		return;
	}

	return OPERATOR_TO_METHOD.get(operator);
}

function isStringMessage(node, context) {
	const value = getConstantInitializer(node, context) ?? node;
	return isStringExpression(unwrapTypeScriptExpression(value));
}

const isTypeScriptFile = filename => /\.(?:ts|mts|cts|tsx)$/i.test(filename);

// A comparison with a boolean literal can use the other operand as a type guard. An optional chain can narrow its receiver.
function isNonNarrowingOperand(node, context) {
	node = unwrapTypeScriptExpression(node);
	return (node.type === 'Literal' && !isBooleanLiteral(node))
		|| (node.type === 'CallExpression' && !node.optional)
		|| node.type === 'AwaitExpression'
		|| isUnshadowedGlobal(node, 'undefined', context);
}

function getTypeScriptSuggestionId(node, comparison, callback, context) {
	// A final direct statement leaves no later code in the callback that could rely on the assertion's narrowing.
	const statement = skipExpressionWrappers(node.parent);
	if (
		callback?.body.type === 'BlockStatement'
		&& statement.type === 'ExpressionStatement'
		&& callback.body.body.at(-1) === statement
	) {
		return SUGGESTION_ID;
	}

	return isNonNarrowingOperand(comparison.left, context) && isNonNarrowingOperand(comparison.right, context)
		? SUGGESTION_ID
		: NARROWING_SUGGESTION_ID;
}

const isNumericLiteral = node => node?.type === 'Literal' && typeof node.value === 'number';

/*
Whether an operand is statically `NaN`-producing: the `NaN` identifier or `Number.NaN`, a division of two number
literals (which can be `0 / 0`), a `Number`/`parseInt`/`parseFloat` call (bare or as a `Number.` method), or a negation of one. A
plain identifier or general call is left to the runtime, matching the rule's best-effort stance.
*/
const isNumberMember = (node, names) => isMemberExpression(node, {properties: names, object: 'Number'});

function couldBeNaN(node) {
	node = unwrapTypeScriptExpression(node);
	if (node.type === 'Identifier') {
		return node.name === 'NaN';
	}

	if (node.type === 'MemberExpression') {
		return isNumberMember(node, ['NaN']);
	}

	if (node.type === 'CallExpression') {
		return node.callee.type === 'Identifier'
			? ['Number', 'parseInt', 'parseFloat'].includes(node.callee.name)
			: isNumberMember(node.callee, ['parseInt', 'parseFloat']);
	}

	if (node.type === 'BinaryExpression' && node.operator === '/') {
		return isNumericLiteral(unwrapTypeScriptExpression(node.left))
			&& isNumericLiteral(unwrapTypeScriptExpression(node.right));
	}

	return node.type === 'UnaryExpression'
		&& (node.operator === '-' || node.operator === '+')
		&& couldBeNaN(node.argument);
}

/* Whether an operand is statically `0` or `-0`, a value on which `===` and `Object.is` differ. */
function isZeroOperand(node) {
	node = unwrapTypeScriptExpression(node);
	if (isNumericLiteral(node)) {
		return node.value === 0;
	}

	// A signed literal is only a zero when the literal is zero: `-1` is an ordinary number on which `===` and `Object.is` agree, so it must not block the fix.
	if (node.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+')) {
		const argument = unwrapTypeScriptExpression(node.argument);
		return isNumericLiteral(argument) && argument.value === 0;
	}

	return false;
}

/*
`strictEqual`/`notStrictEqual` use `Object.is`, which differs from `===`/`!==` on `NaN` and `±0`, so
the fix is suppressed only when an operand is one of those values. `equal`/`notEqual` are `==`/`!=`
with `NaN` treated as equal to itself, so they differ when both operands are `NaN`. One visible `NaN` operand is enough to suppress the fix, since the other side may be `NaN` at runtime: `a == NaN` is always false, while `equal(a, NaN)` passes when `a` is `NaN`.
*/
function operandDivergesFromReplacement(operator, left, right, context) {
	// A binding is read the way `isPrimitiveOperand` reads it, so `const expected = 0` blocks the fix the way a literal `0` does.
	left = getConstantInitializer(left, context) ?? left;
	right = getConstantInitializer(right, context) ?? right;
	if (couldBeNaN(left) || couldBeNaN(right)) {
		return true;
	}

	return isStrictOperator(operator) && (isZeroOperand(left) || isZeroOperand(right));
}

/** @param {import('eslint').Rule.RuleContext} context */
const create = context => {
	const {sourceCode} = context;
	const imports = resolveImports(context);
	if (!imports.isAssertOrTestFile) {
		return;
	}

	// `assert.ok()` can narrow types using the full comparison. Of the replacements, only `strictEqual` is an assertion signature, and it can still lose narrowing. https://github.com/sindresorhus/eslint-node-test/issues/41
	// The opt-in offers manual suggestions because a rewrite can change narrowing.
	// Use the virtual filename for Markdown code blocks and look for `@ts-check` before the first statement in JavaScript.
	const isTypeChecked = isTypeScriptFile(context.filename)
		|| sourceCode.parserServices?.program?.getCompilerOptions?.().checkJs === true
		|| sourceCode.getCommentsBefore(sourceCode.ast.body[0]).some(comment => comment.type === 'Line' && /^\/?\s*@ts-check(?:[\s:]|$)/i.test(comment.value));
	const {checkPotentiallyNarrowingComparisons} = context.options[0];

	const tracker = createContextTracker(imports, {trackHooks: true});

	context.on('CallExpression', node => {
		tracker.update(node);

		const parsed = parseSupportedAssertionCall(node, imports, tracker);
		// Only the truthiness assertions (`assert(…)` / `assert.ok(…)`) benefit.
		if (parsed?.method !== 'ok') {
			return;
		}

		const [rawArgument, message] = node.arguments;
		// Unwrap TypeScript casts (`(a === b) as boolean`) so the comparison is still recognized.
		const argument = rawArgument && unwrapTypeScriptExpression(rawArgument);
		if (argument?.type !== 'BinaryExpression') {
			return;
		}

		const replacement = getComparisonReplacement(argument, parsed.isStrict, context);
		if (!replacement) {
			return;
		}

		const suggestionMessageId = isTypeChecked
			? getTypeScriptSuggestionId(node, argument, tracker.currentCallback(), context)
			: undefined;
		if (suggestionMessageId === NARROWING_SUGGESTION_ID && !checkPotentiallyNarrowingComparisons) {
			return;
		}

		// A TypeScript wrapper on the callee (`assert!`, `(assert as any)`) is not part of the assert call, so rewrite the callee inside it and leave the wrapper in place.
		const callee = unwrapTypeScriptExpression(node.callee);
		const method = callee.type === 'MemberExpression' ? callee.property.name : 'ok';

		const problem = {
			node,
			messageId: MESSAGE_ID,
			data: {method, replacement, operator: argument.operator},
		};

		// Skip the autofix when it would be unsafe: extra parentheses or a comment inside
		// the comparison would be mangled by the rewrite, and a bare named import (`ok`)
		// cannot be rewritten to an unimported `strictEqual`.
		const isBareNamedImport = callee.type === 'Identifier' && !imports.assertNamespace.has(callee.name);
		if (
			isBareNamedImport
			|| isParenthesized(argument, context)
			|| sourceCode.getCommentsInside(argument).length > 0
			// Lazy messages receive different arguments, and explicit nullish messages are validated differently.
			|| (message && !isStringMessage(message, context))
			// The replacement is not always equivalent to the operator: `strictEqual`/`notStrictEqual` use `Object.is`, which differs from `===`/`!==` on `NaN` and `±0`, and `equal`/`notEqual` treat `NaN` as equal to itself while `==`/`!=` do not. When an operand would make the rewrite flip the assertion's outcome, it is only reported.
			|| operandDivergesFromReplacement(argument.operator, argument.left, argument.right, context)
		) {
			return problem;
		}

		const fix = function * (fixer) {
			// `assert.ok(…)` / `t.assert.ok(…)` rewrite just the method, while the bare
			// `assert(…)` namespace function becomes `assert.strictEqual(…)`.
			yield callee.type === 'MemberExpression'
				? fixer.replaceText(callee.property, replacement)
				: fixer.replaceText(callee, `${callee.name}.${replacement}`);

			// Split the comparison into two arguments: `left === right` -> `left, right`.
			// Use the parenthesized ranges so parenthesized operands stay intact.
			const leftEnd = getParenthesizedRange(argument.left, context)[1];
			const rightStart = getParenthesizedRange(argument.right, context)[0];
			yield fixer.replaceTextRange([leftEnd, rightStart], ', ');
		};

		if (suggestionMessageId) {
			problem.suggest = [{
				messageId: suggestionMessageId,
				data: {replacement},
				fix,
			}];
		} else {
			problem.fix = fix;
		}

		return problem;
	});

	context.onExit('CallExpression', node => {
		tracker.leave(node);
	});
};

/** @type {import('eslint').Rule.RuleModule} */
const config = {
	create,
	meta: {
		type: 'suggestion',
		docs: {
			description: 'Prefer an equality assertion over a truthiness assertion on a comparison.',
			recommended: 'unopinionated',
		},
		fixable: 'code',
		hasSuggestions: true,
		schema: [
			{
				type: 'object',
				properties: {
					checkPotentiallyNarrowingComparisons: {
						type: 'boolean',
						description: 'Also report comparisons that may affect narrowing in TypeScript and checked JavaScript files.',
					},
				},
				additionalProperties: false,
			},
		],
		defaultOptions: [{checkPotentiallyNarrowingComparisons: false}],
		messages,
		languages: ['js/js'],
	},
};

export default config;
