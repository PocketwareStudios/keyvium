<script lang="ts">
	import { buttonName, modifierText, type InputEvent } from '../core/events.ts';
	import { keyName } from '../core/keys.ts';
	import { DEFAULT_PORT, type MacMessage } from '../core/protocol.ts';
	import { outerEdgeAt, screenAt, type Edge, type Screen } from '../core/screens.ts';
	import { DEFAULT_CONFIG, Switcher, type SwitchResult } from '../core/switcher.ts';
	import { native, onInput, onScreensChanged } from './host.ts';
	import { Link, newCode, type Agent } from './link.ts';

	const LOG_SIZE = 30;
	const SIDES: Edge[] = ['left', 'right', 'top', 'bottom'];

	// Settings, kept between launches.
	const saved = JSON.parse(localStorage.getItem('mnm.settings') ?? '{}');
	let side = $state<Edge>(SIDES.includes(saved.side) ? saved.side : DEFAULT_CONFIG.side);
	let cmdAsCtrl = $state<boolean>(saved.cmdAsCtrl ?? DEFAULT_CONFIG.cmdAsCtrl);
	let code = $state<string>(localStorage.getItem('mnm.code') ?? newCode());
	$effect(() => {
		localStorage.setItem('mnm.settings', JSON.stringify({ side, cmdAsCtrl }));
		localStorage.setItem('mnm.code', code);
		switcher.config.side = side;
		switcher.config.cmdAsCtrl = cmdAsCtrl;
	});

	let trusted = $state(native.trusted());
	let capturing = $state(false);
	let screens = $state<Screen[]>(native.screens());
	let pointer = $state({ x: 0, y: 0 });
	let remotePointer = $state({ x: 0, y: 0 });
	let where = $state<'local' | 'remote'>('local');
	let listening = $state('starting…');
	let agent = $state<Agent | null>(null);
	let notice = $state('');
	let log = $state<{ id: number; text: string }[]>([]);
	let nextId = 1;

	// Configured by the effects (settings above, screens here), which run before any input arrives.
	const switcher = new Switcher();
	$effect(() => {
		switcher.screens = screens;
	});

	const link = new Link(DEFAULT_PORT, () => code, {
		listening: (port, addresses) => (listening = `port ${port} on ${addresses.join(', ') || 'no network'}`),
		agent: (a) => {
			agent = a;
			switcher.desktop = a?.desktop ?? null;
			if (!a && switcher.where === 'remote') {
				apply(switcher.forceLocal());
				native.setRemote(false, NaN, NaN);
				notice = 'The agent disconnected: input is back on this Mac.';
			}
		},
		error: (message) => (notice = message)
	}, 'Mister Net Mouse');

	function send(message: MacMessage) {
		link.send(message);
	}

	/** Carries out what the switcher decided. */
	function apply(r: SwitchResult) {
		if (r.entered) {
			native.setRemote(true, NaN, NaN);
			send({ t: 'enter' });
		}
		if (r.input.length) send({ t: 'input', ev: r.input });
		if (r.left) {
			native.setRemote(false, r.left.x, r.left.y);
			send({ t: 'leave' });
		}
		where = switcher.where;
	}

	function describe(e: InputEvent): string | undefined {
		switch (e.type) {
			case 'down':
			case 'up':
				return `${buttonName(e.button)} ${e.type}${e.clicks > 1 ? ` ×${e.clicks}` : ''}`;
			case 'scroll':
				return `scroll ${e.dx.toFixed(0)}, ${e.dy.toFixed(0)}`;
			case 'keydown':
			case 'keyup':
				return e.repeat ? undefined : `${modifierText(e.flags)}${keyName(e.code)} ${e.type === 'keydown' ? 'down' : 'up'}`;
			case 'flags':
				return `${keyName(e.code)}  modifiers: ${modifierText(e.flags) || 'none'}`;
			case 'forcedLocal':
				return `back to this Mac (${e.reason === 'hotkey' ? '⌃⌥⌘Esc' : 'no heartbeat'})`;
			case 'move':
				return undefined;
		}
	}

	onInput((batch) => {
		const forced = batch.find((e) => e.type === 'forcedLocal');
		if (forced) {
			apply(switcher.forceLocal()); // releases what is down there
			send({ t: 'leave' });
		}
		const remoteBefore = switcher.where === 'remote';
		apply(switcher.handle(batch.filter((e) => e.type !== 'forcedLocal')));
		if (switcher.where === 'remote') native.heartbeat();

		const lines: { id: number; text: string }[] = [];
		for (const e of batch) {
			if (e.type === 'move' && switcher.where === 'local') pointer = { x: e.x, y: e.y };
			if (e.type === 'move' && switcher.where === 'remote') remotePointer = { x: switcher.rx, y: switcher.ry };
			const text = describe(e);
			if (text) lines.push({ id: nextId++, text: (remoteBefore ? '→ ' : '') + text });
		}
		if (lines.length) log = [...lines.reverse(), ...log].slice(0, LOG_SIZE);
	});

	onScreensChanged(() => {
		screens = native.screens();
	});

	$effect(() => {
		const timer = setInterval(() => {
			// The permission can be granted while the app runs: start as soon as it is.
			if (!trusted && native.trusted()) {
				trusted = true;
				setCapture(true);
			}
			if (switcher.where === 'remote') {
				native.heartbeat();
				send({ t: 'ping' });
			}
		}, 500);
		return () => clearInterval(timer);
	});

	function setCapture(on: boolean) {
		if (on) capturing = native.start();
		else {
			if (switcher.where === 'remote') apply(switcher.forceLocal());
			native.stop();
			capturing = false;
		}
	}

	if (native.trusted()) setCapture(true);

	const screen = $derived(screenAt(screens, pointer));
	const edge = $derived(outerEdgeAt(screens, pointer));
	const sideLabel: Record<Edge, string> = { left: 'Left', right: 'Right', top: 'Above', bottom: 'Below' };
</script>

<box gap={14} padding={20} grow>
	<box gap={2}>
		<text size={22} weight="bold">Mister Net Mouse</text>
		<text color="secondary">Push the pointer off the {side === 'top' ? 'top' : side === 'bottom' ? 'bottom' : side} edge to use the Ubuntu machine. ⌃⌥⌘Esc always brings it back.</text>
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

	<box gap={4} padding={12} radius={8} background={where === 'remote' ? '#30D15840' : '#8E8E9320'}>
		<text size={17} weight="semibold">{where === 'remote' ? `Pointer on ${agent?.name ?? 'the agent'}` : 'Pointer on this Mac'}</text>
		{#if where === 'remote'}
			<text color="secondary">At {Math.round(remotePointer.x)}, {Math.round(remotePointer.y)} there · move back over the {side === 'right' ? 'left' : side === 'left' ? 'right' : side === 'top' ? 'bottom' : 'top'} edge to return</text>
		{:else}
			<text color="secondary">{Math.round(pointer.x)}, {Math.round(pointer.y)} {screen ? `on ${screen.name}` : ''}{edge ? ` · at the ${edge} edge` : ''}</text>
		{/if}
	</box>

	<box gap={6}>
		<text weight="semibold">Ubuntu agent</text>
		{#if agent}
			<text>{agent.name} ({agent.address}) · desktop {agent.desktop.width}×{agent.desktop.height}</text>
		{:else}
			<text color="secondary">Waiting for the agent · listening on {listening}</text>
		{/if}
		<box direction="row" gap={8} align="center">
			<text>Pairing code</text>
			<text size={17} weight="bold">{code}</text>
			<button onclick={() => (code = newCode())}>New code</button>
		</box>
		{#if notice}
			<text color="secondary">{notice}</text>
		{/if}
	</box>

	<box gap={6}>
		<text weight="semibold">Where the Ubuntu screen is</text>
		<box direction="row" gap={6}>
			{#each SIDES as s (s)}
				<button disabled={s === side} onclick={() => (side = s)}>{sideLabel[s]}</button>
			{/each}
		</box>
		<box direction="row" gap={8} align="center">
			<toggle checked={cmdAsCtrl} onchange={(e) => (cmdAsCtrl = e.currentTarget.checked)} />
			<text>⌘ types Ctrl there (⌘C, ⌘V…), ⌃ types Super</text>
		</box>
		<box direction="row" gap={8} align="center">
			<toggle checked={capturing} disabled={!trusted} onchange={(e) => setCapture(e.currentTarget.checked)} />
			<text>{capturing ? 'Capturing input' : 'Not capturing: the pointer stays on this Mac'}</text>
		</box>
	</box>

	<text weight="semibold">Events (newest first, → went to Ubuntu)</text>
	<scroll gap={3} grow>
		{#each log as line (line.id)}
			<text size={12}>{line.text}</text>
		{:else}
			<text color="secondary">Click, scroll or type anywhere.</text>
		{/each}
	</scroll>
</box>
