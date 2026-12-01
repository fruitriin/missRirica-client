import js from '@eslint/js';

export default [
	js.configs.recommended,
	{
		files: ['script/**/*.mjs'],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: 'module',
			globals: {
				console: 'readonly',
				process: 'readonly',
			},
		},
	},
	{
		files: ['src/shell/**/*.js'],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: 'module',
			globals: {
				window: 'readonly',
				document: 'readonly',
				localStorage: 'readonly',
				sessionStorage: 'readonly',
				AbortSignal: 'readonly',
				location: 'readonly',
				fetch: 'readonly',
				URL: 'readonly',
				URLSearchParams: 'readonly',
				history: 'readonly',
				console: 'readonly',
			},
		},
	},
];
