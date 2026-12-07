import { defineConfig } from 'vitest/config';

// Own config so vitest does not pick up a config file further up the tree.
export default defineConfig({
	root: import.meta.dirname,
	test: {
		include: ['test/**/*.test.ts'],
		environment: 'node',
	},
});
