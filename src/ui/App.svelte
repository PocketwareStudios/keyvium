<script lang="ts">
	import { buttonName, modifierText, type InputEvent } from '../core/events.ts';
	import { keyName } from '../core/keys.ts';
	import { alongEdge, outerEdgeAt, screenAt, type Edge, type Screen } from '../core/screens.ts';
	import { native, onInput, onScreensChanged } from './host.ts';

	const LOG_SIZE = 40;
	const EDGE_MARGIN = 0;

	let trusted = $state(native.trusted());
	let capturing = $state(false);
	let screens = $state<Screen[]>(native.screens());
	let pointer = $state({ x: 0, y: 0 });
	let edge = $state<Edge | undefined>();
	let edgeAt = $state(0);
	let counts = $state({ moves: 0, clicks: 0, keys: 0, scrolls: 0 });
	let movesPerSecond = $state(0);
	let log = $state<{ id: number; text: string }[]>([]);
	let nextId = 1;
	let movesThisSecond = 0;

	const screen = $derived(screenAt(screens, pointer));

	function describe(e: InputEvent): string | undefined {
		switch (e.type) {
			case 'down':
			case 'up':
				return `${buttonName(e.button)} ${e.type}${e.clicks > 1 ? ` ×${e.clicks}` : ''} at ${Math.round(e.x)}, ${Math.round(e.y)}`;
			case 'scroll':
				return `scroll ${e.dx.toFixed(0)}, ${e.dy.toFixed(0)}`;
			case 'keydown':
			case 'keyup':
				return `${modifierText(e.flags)}${keyName(e.code)} ${e.type === 'keydown' ? (e.repeat ? 'repeat' : 'down') : 'up'}`;
			case 'flags':
				return `${keyName(e.code)}  modifiers: ${modifierText(e.flags) || 'none'}`;
			case 'move':
				return undefined; // too many to list: shown in the pointer row
		}
	}

	onInput((batch) => {
		const lines: { id: number; text: string }[] = [];
		for (const e of batch) {
			if (e.type === 'move') {
				pointer = { x: e.x, y: e.y };
				counts.moves += e.count;
				movesThisSecond += e.count;
			} else if (e.type === 'down') counts.clicks++;
			else if (e.type === 'keydown') counts.keys++;
			else if (e.type === 'scroll') counts.scrolls++;
			const text = describe(e);
			if (text) lines.push({ id: nextId++, text });
		}
		if (lines.length) log = [...lines.reverse(), ...log].slice(0, LOG_SIZE);
		edge = outerEdgeAt(screens, pointer, EDGE_MARGIN);
		const s = screenAt(screens, pointer);
		if (edge && s) edgeAt = alongEdge(s, edge, pointer);
	});

	onScreensChanged(() => (screens = native.screens()));

	$effect(() => {
		const timer = setInterval(() => {
			movesPerSecond = movesThisSecond;
			movesThisSecond = 0;
			// The permission can be granted while the app runs: start as soon as it is.
			if (!trusted && native.trusted()) {
				trusted = true;
				setCapture(true);
			}
		}, 1000);
		return () => clearInterval(timer);
	});

	function setCapture(on: boolean) {
		if (on) capturing = native.start();
		else {
			native.stop();
			capturing = false;
		}
	}

	if (native.trusted()) setCapture(true);

	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
	const edgeText = $derived(edge ? `${edge} edge, ${Math.round(edgeAt * 100)}% along` : 'not at an outer edge');
</script>

<box gap={14} padding={20} grow>
	<box gap={2}>
		<text size={22} weight="bold">Mister Net Mouse</text>
		<text color="secondary">Milestone 1: this Mac's mouse and keyboard, as the event tap sees them.</text>
	</box>

	{#if !trusted}
		<box gap={8} padding={12} radius={8} background="#F5A62338">
			<text weight="semibold">Accessibility permission needed</text>
			<text>Turn on Mister Net Mouse in System Settings › Privacy & Security › Accessibility. Capture starts by itself once it is on.</text>
			<box direction="row">
				<button onclick={() => native.requestTrust()}>Open the permission prompt</button>
			</box>
		</box>
	{/if}

	<box direction="row" gap={8} align="center">
		<toggle checked={capturing} disabled={!trusted} onchange={(e) => setCapture(e.currentTarget.checked)} />
		<text>{capturing ? 'Capturing (events still reach this Mac)' : 'Not capturing'}</text>
	</box>

	<box gap={4} padding={12} radius={8} background={edge ? '#0A84FF40' : '#8E8E9320'}>
		<text size={17} weight="semibold">Pointer {Math.round(pointer.x)}, {Math.round(pointer.y)}</text>
		<text color="secondary">{screen ? `on ${screen.name}` : 'off screen'} · {edgeText}</text>
		<text color="secondary"
			>{movesPerSecond} moves/s · {plural(counts.moves, 'move')} · {plural(counts.clicks, 'click')} · {plural(counts.keys, 'key')} · {plural(counts.scrolls, 'scroll')}</text
		>
	</box>

	<box gap={4}>
		<text weight="semibold">Screens</text>
		{#each screens as s (s.id)}
			<text color="secondary"
				>{s.name}{s.main ? ' (main)' : ''}: {s.width}×{s.height} at {s.x}, {s.y}</text
			>
		{:else}
			<text color="secondary">No screen reported by the host.</text>
		{/each}
	</box>

	<text weight="semibold">Events (newest first)</text>
	<scroll gap={3} grow>
		{#each log as line (line.id)}
			<text size={12}>{line.text}</text>
		{:else}
			<text color="secondary">Click, scroll or type anywhere.</text>
		{/each}
	</scroll>
</box>
