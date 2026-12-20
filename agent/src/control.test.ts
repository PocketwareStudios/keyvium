import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { settingsIn } from '../../src/core/protocol.ts';
import { ControlServer, serverAddress, type AgentState } from './control.ts';

test('the window gets the state, then every change, and its commands arrive', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'keyvium-'));
	const path = join(dir, 's');
	const state: AgentState = { server: '', paired: false, connected: false, problem: '', pointer: 'here', settings: null, desktop: null, tray: true, devices: [], log: [] };
	const got: unknown[] = [];
	const server = new ControlServer(path, () => state, {
		set: (p) => got.push(settingsIn(p)),
		tray: (on) => got.push(on),
		connect: (s, c) => {
			got.push([s, c]);
			state.connected = true;
			server.changed();
			server.changed();
		}
	});
	server.listen();
	while (!statSync(path, { throwIfNoEntry: false })) await new Promise((r) => setTimeout(r, 5));
	const client = connect(path);
	const lines = createInterface({ input: client });
	const [first] = await once(lines, 'line');
	assert.equal(JSON.parse(first).connected, false);
	assert.equal(statSync(path).mode & 0o777, 0o600);
	client.write('nonsense\n{"t":"set","place":{"x":5,"y":"6"},"cmdAsCtrl":false,"clip":"yes","authority":"me"}\n{"t":"tray","on":false}\n{"t":"connect","server":" ws://mac:1 ","code":""}\n');
	const [second] = await once(lines, 'line');
	assert.equal(JSON.parse(second).connected, true);
	assert.deepEqual(got, [{ cmdAsCtrl: false }, false, ['ws://mac:1', undefined]]);
	client.destroy();
	server.close();
	rmSync(dir, { recursive: true });
});

test('the Mac as typed', () => {
	assert.equal(serverAddress(' macbook.local '), 'ws://macbook.local:24801');
	assert.equal(serverAddress('ws://192.168.1.5:9000/'), 'ws://192.168.1.5:9000');
});
