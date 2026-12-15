import { defineConfig } from 'vite';
import { svelteAppKit } from 'svelte-appkit/vite';

// Builds dist/app.js, the one script the macOS host (run.sh) loads.
export default defineConfig({
	plugins: [svelteAppKit({ entry: 'src/ui/main.ts' })],
	// svelte-appkit is linked from a checkout with its own node_modules: keep one Svelte runtime.
	resolve: { dedupe: ['svelte'] }
});
