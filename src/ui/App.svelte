<script lang="ts">
	import { ClipSync } from '../core/clipboard.ts';
	import { buttonName, modifierText, type InputEvent } from '../core/events.ts';
	import { keyName } from '../core/keys.ts';
	import { DEFAULT_PORT, settingsIn, type AgentMessage, type Authority, type MacMessage } from '../core/protocol.ts';
	import { Receiver, type Injection } from '../core/receiver.ts';
	import { arrange, beside, pointIn, rectsIn, seams, shift } from '../core/placement.ts';
	import { screenAt, type Edge, type Point, type Rect, type Screen } from '../core/screens.ts';
	import { DEFAULT_CONFIG, Switcher, type SwitchResult } from '../core/switcher.ts';
	import { strongCode } from '../core/secure.ts';
	import { native, newCode, onInput, onMapDrag, onScreensChanged, pick, primitives } from './host.ts';
	import { Link, type Agent } from './link.ts';

	const LOG_SIZE = 30;
	const SIDES: Edge[] = ['left', 'right', 'top', 'bottom'];

	// Settings, kept between launches.
	const saved = JSON.parse(localStorage.getItem('keyvium.settings') ?? '{}');
	// Where the Ubuntu desktop was dragged to. Before that, a side (all there was before the map).
	const side: Edge = SIDES.includes(saved.side) ? saved.side : 'right';
	let dragged = $state<Point | undefined>(pointIn(saved.place));
	/** Its screens, kept for when it is away. */
	let agentScreens = $state.raw<Rect[]>(rectsIn(saved.agentScreens));
	let cmdAsCtrl = $state<boolean>(saved.cmdAsCtrl ?? DEFAULT_CONFIG.cmdAsCtrl);
	let authority = $state<Authority>(saved.authority === 'agent' ? 'agent' : 'mac');
	let shareClip = $state<boolean>(saved.clip ?? true);
	let tray = $state<boolean>(saved.tray ?? true);
	/** The agent's name, kept for when it is away. */
	let agentName = $state<string>(saved.agentName ?? 'Ubuntu');
	// The pairing code is the key to the encrypted link: a stored code from before encryption (6 digits)
	// is replaced by a strong one.
	const storedCode = localStorage.getItem('keyvium.code') ?? '';
	let code = $state<string>(strongCode(storedCode) ? storedCode : newCode());
	$effect(() => {
		localStorage.setItem('keyvium.settings', JSON.stringify({ side, place: dragged, agentScreens, cmdAsCtrl, authority, clip: shareClip, tray, agentName }));
		native.setTray(tray);
		localStorage.setItem('keyvium.code', code);
		switcher.config.cmdAsCtrl = cmdAsCtrl;
		receiver.cmdAsCtrl = cmdAsCtrl;
	});
	// Role changes: tell the agent; the side that stops being authoritative lets go of everything.
	$effect(() => {
		const role = { authority, place, screens, clip: shareClip, cmdAsCtrl };
		if (role.authority === 'agent' && switcher.where === 'remote') {
			apply(switcher.forceLocal());
			native.setRemote(false, NaN, NaN);
		}
		if (role.authority === 'mac' && receiver.active) inject(receiver.release());
		switcher.desktop = role.authority === 'mac' ? (agent?.desktop ?? null) : null;
		send({ t: 'role', ...role });
	});

	let trusted = $state(native.trusted());
	let capturing = $state(false);
	let screens = $state.raw<Screen[]>(native.screens());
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
	const receiver = new Receiver();
	let receiving = $state(false);
	$effect(() => {
		switcher.screens = screens;
		receiver.screens = screens;
		switcher.place = place;
		receiver.agentScreens = shift(agentScreens, place);
	});

	// ---- The map of the screens ----
	/** The wished place, or the nearest that touches: screens come and go. */
	const place = $derived(arrange(screens, agentScreens, dragged ?? beside(screens, agentScreens, side)));
	/** While dragging: only the map follows. */
	let dragging = $state<Point | undefined>();
	$effect(() => {
		const at = dragging ?? place;
		const moving = shift(agentScreens, at);
		native.setMap({ fixed: screens, fixedName: 'This Mac', moving, movingName: agentName, place: at, seams: seams(screens, moving) });
	});
	onMapDrag((x, y, magnet, done) => {
		const at = arrange(screens, agentScreens, { x, y }, magnet);
		dragging = done ? undefined : at;
		if (done) dragged = at;
	});

	const crypto = primitives();
	if (!crypto) throw new Error('Keyvium needs its macOS host (CryptoKit) for the encrypted link');
	const link = new Link(DEFAULT_PORT, crypto, () => code, () => ({ authority, place, screens, clip: shareClip, cmdAsCtrl }), {
		listening: (port, addresses) => (listening = `port ${port} on ${addresses.join(', ') || 'no network'}`),
		message: (m) => fromAgent(m),
		agent: (a) => {
			agent = a;
			if (a) {
				agentName = a.name;
				agentScreens = a.desktop.monitors;
			}
			clip.last = null; // a new agent has its own clipboard
			switcher.desktop = authority === 'mac' ? (a?.desktop ?? null) : null;
			if (!a && receiver.active) {
				inject(receiver.release());
				receiving = false;
			}
			if (!a && switcher.where === 'remote') {
				apply(switcher.forceLocal());
				native.setRemote(false, NaN, NaN);
				notice = 'The agent disconnected: input is back on this Mac.';
			}
		},
		error: (message) => (notice = message)
	}, 'Keyvium');

	function send(message: MacMessage) {
		link.send(message);
	}

	// ---- Clipboard: follows the pointer (src/core/clipboard.ts) ----
	const clip = new ClipSync();

	/** Control is leaving this Mac: send the pasteboard if it changed. */
	function sendClip() {
		if (!shareClip || !agent) return;
		const text = clip.outgoing(native.clipboard());
		if (text !== undefined) {
			send({ t: 'clip', text });
			addLog(`clipboard → ${agent.name} (${chars(text)})`);
		} else if (clip.tooLarge) notice = 'The copied text is too large to share (over a million characters).';
	}

	function receiveClip(text: string) {
		if (!shareClip) return;
		const t = clip.incoming(text);
		if (t === undefined) return;
		native.setClipboard(t);
		addLog(`clipboard ← ${agent?.name ?? 'Ubuntu'} (${chars(t)})`);
	}

	function chars(t: string) {
		return t.length === 1 ? '1 character' : `${t.length.toLocaleString()} characters`;
	}

	function addLog(text: string) {
		log = [{ id: nextId++, text }, ...log].slice(0, LOG_SIZE);
	}

	/** Carries out what the switcher decided. */
	function apply(r: SwitchResult) {
		if (r.entered) {
			native.setRemote(true, NaN, NaN);
			sendClip();
			send({ t: 'enter' });
		}
		if (r.input.length) send({ t: 'input', ev: r.input });
		if (r.left) {
			native.setRemote(false, r.left.x, r.left.y);
			send({ t: 'leave' });
		}
		where = switcher.where;
	}

	/** Input from the agent, when it is authoritative. */
	function fromAgent(m: AgentMessage) {
		if (m.t === 'clip') return receiveClip(m.text);
		if (m.t === 'set') {
			// Changed in the Ubuntu window. The effects above save it and answer with the new role.
			const s = settingsIn(m);
			authority = s.authority ?? authority;
			if (s.place) dragged = arrange(screens, agentScreens, s.place);
			shareClip = s.clip ?? shareClip;
			cmdAsCtrl = s.cmdAsCtrl ?? cmdAsCtrl;
			return;
		}
		if (authority !== 'agent') return;
		switch (m.t) {
			case 'cross':
				inject(receiver.cross(pointIn(m) ?? { x: 0, y: 0 }));
				receiving = receiver.active;
				return;
			case 'input': {
				const r = receiver.handle(m.ev);
				inject(r.inject);
				if (r.back !== undefined) {
					sendClip();
					send({ t: 'return', ...r.back });
				}
				receiving = receiver.active;
				return;
			}
			case 'released':
				if (receiver.active) sendClip();
				inject(receiver.release());
				receiving = false;
				return;
		}
	}

	function inject(list: Injection[]) {
		for (const i of list) {
			if (i.kind === 'move') native.inject('move', i.x, i.y);
			else if (i.kind === 'button') native.inject('button', i.button, i.down ? 1 : 0);
			else if (i.kind === 'scroll') native.inject('scroll', i.dy, i.dx);
			else native.inject('key', i.code, i.held ? 2 : i.down ? 1 : 0);
		}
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

	// The menu bar menu's first line.
	$effect(() => {
		const name = agent?.name ?? 'Ubuntu';
		native.setStatus(
			!trusted
				? 'Needs the Accessibility permission'
				: !agent
					? 'Waiting for the Ubuntu agent'
					: authority === 'agent'
						? receiving
							? `${name}'s mouse and keyboard are here`
							: `Pointer on ${name}`
						: where === 'remote'
							? `Pointer on ${name}`
							: 'Pointer on this Mac'
		);
	});

	/** The computers whose mouse and keyboard can be shared. */
	const computers = $derived<{ id: Authority; name: string }[]>([
		{ id: 'mac', name: 'This Mac' },
		{ id: 'agent', name: agentName }
	]);
	const owner = $derived(computers.findIndex((c) => c.id === authority));

	const screen = $derived(screenAt(screens, pointer));
</script>

<box gap={14} padding={20} grow>
	<box gap={2}>
		<text size={22} weight="bold">Keyvium</text>
		<text color="secondary"
			>{authority === 'mac'
				? 'Push the pointer over the blue edge in the map to use the Ubuntu machine. ⌃⌥⌘Esc always brings it back.'
				: 'The Ubuntu machine owns the mouse and keyboard; this Mac receives them.'}</text
		>
	</box>

	{#if !trusted}
		<box gap={8} padding={12} radius={8} background="#F5A62338">
			<text weight="semibold">Accessibility permission needed</text>
			<text>Turn on Keyvium in System Settings › Privacy & Security › Accessibility (some macOS 27 versions call it Device Control and Data Access). Capture starts by itself once it is on.</text>
			<box direction="row">
				<button onclick={() => native.requestTrust()}>Open the permission prompt</button>
			</box>
		</box>
	{/if}

	<box gap={4} padding={12} radius={8} background={where === 'remote' || receiving ? '#30D15840' : '#8E8E9320'}>
		<text size={17} weight="semibold"
			>{authority === 'agent'
				? receiving
					? `${agent?.name ?? 'Ubuntu'}'s mouse and keyboard are on this Mac`
					: agent
						? `Pointer on ${agent.name}: push it over the blue edge to come here`
						: 'Waiting for the agent, which owns the mouse and keyboard'
				: where === 'remote'
					? `Pointer on ${agent?.name ?? 'the agent'}`
					: 'Pointer on this Mac'}</text
		>
		{#if authority === 'agent'}
			<text color="secondary">Ctrl+Alt+Super+Esc on {agent?.name ?? 'Ubuntu'}'s keyboard always takes it back there.</text>
		{:else if where === 'remote'}
			<text color="secondary">At {Math.round(remotePointer.x)}, {Math.round(remotePointer.y)} there · move back over the blue edge to return</text>
		{:else}
			<text color="secondary">{Math.round(pointer.x)}, {Math.round(pointer.y)} {screen ? `on ${screen.name}` : ''}</text>
		{/if}
	</box>

	<box gap={6}>
		<text weight="semibold">Screens</text>
		<!-- The host puts the map here: Sources/Keyvium/ScreenMap.swift. -->
		<img alt="screen-map" height={190} />
		<text color="secondary"
			>{agentScreens.length
				? `Drag ${agentName} to where it really is. The pointer goes over at the blue edge.`
				: 'The Ubuntu screens show up here once its agent has connected.'}</text
		>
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
			<text size={15} weight="bold">{native.picture ? '•••••' : code}</text>
		</box>
		<box direction="row" gap={8} align="center">
			<button onclick={() => native.setClipboard(code)}>Copy code</button>
			<button
				onclick={() => {
					code = newCode();
					link.drop('new pairing code');
				}}>New code</button>
			<text color="secondary">The link is encrypted with this code; give it to the agent once (--code).</text>
		</box>
		{#if notice}
			<text color="secondary">{notice}</text>
		{/if}
	</box>

	<box gap={6}>
		<text weight="semibold">Mouse and keyboard to share</text>
		<box direction="row" gap={6}>
			<button onclick={() => pick(computers.map((c) => c.name), owner, (i) => (authority = computers[i].id))}
				>{computers[owner].name}  ▾</button>
		</box>
	</box>

	<box gap={6}>
		<box direction="row" gap={8} align="center">
			<toggle checked={cmdAsCtrl} onchange={(e) => (cmdAsCtrl = e.currentTarget.checked)} />
			<text>⌘ ↔ Ctrl: ⌘ types Ctrl on Ubuntu, and its Ctrl types ⌘ here</text>
		</box>
		<box direction="row" gap={8} align="center">
			<toggle checked={shareClip} onchange={(e) => (shareClip = e.currentTarget.checked)} />
			<text>Share the clipboard: copied text follows the pointer to the other computer</text>
		</box>
		<box direction="row" gap={8} align="center">
			<toggle checked={tray} onchange={(e) => (tray = e.currentTarget.checked)} />
			<text>Show in the menu bar{tray ? '' : ' (hidden: open the app again to see this window, ⌘Q quits)'}</text>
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
