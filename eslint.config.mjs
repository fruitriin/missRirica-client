import js from '@eslint/js';

export default [
	js.configs.recommended,
	{
		files: ['script/**/*.mjs', 'test/**/*.mjs'],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: 'module',
			globals: {
				console: 'readonly',
				process: 'readonly',
				Buffer: 'readonly',
				fetch: 'readonly',
				URL: 'readonly',
				URLSearchParams: 'readonly',
				setTimeout: 'readonly',
				clearTimeout: 'readonly',
				AbortSignal: 'readonly',
			},
		},
	},
	{
		files: ['src/shell/**/*.js', 'src/shell-sentry/**/*.js'],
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
				navigator: 'readonly',
				getComputedStyle: 'readonly',
				Request: 'readonly',
				Response: 'readonly',
				atob: 'readonly',
				Blob: 'readonly',
				FormData: 'readonly',
				CustomEvent: 'readonly',
				MutationObserver: 'readonly',
				queueMicrotask: 'readonly',
				Event: 'readonly',
			},
		},
	},
];
