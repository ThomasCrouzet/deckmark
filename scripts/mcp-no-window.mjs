// Prove that `DeckMark --mcp` opens no window (issue #975, acceptance row 2).
//
// The script starts the real binary with `--mcp` against a temporary root and
// an isolated agent data directory, completes an initialize handshake, and
// then reads the window list of the process:
//
// - macOS: CGWindowListCopyWindowInfo filtered by the owner PID, through a
//   small Swift helper. Swift ships with macOS and with the CI runners. When
//   the window list of the whole session is empty, the check exits 2 instead
//   of passing vacuously.
// - Linux: the X window list of the display. `xdotool search --pid` when
//   xdotool is already installed, else a before/after diff of
//   `xwininfo -root -children` on a dedicated display (its own xvfb-run
//   session, where no other client runs). When neither tool is installed,
//   the script exits 2 and names the gap; it never installs anything.
// - other platforms: exit 2 with a clear message.
//
// Exit codes: 0 no window, 1 a window was found, 2 the check cannot run.
// The check covers windows only; a Dock or taskbar icon is out of scope.
//
// Usage: node scripts/mcp-no-window.mjs [binary]
// The binary comes from the argument, then DECKMARK_MCP_BIN, then
// src-tauri/target/debug/deckmark. MCP_NO_WINDOW_OUTPUT names an optional
// directory that receives the evidence JSON.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const binary = resolve(
	process.argv[2] ??
		process.env.DECKMARK_MCP_BIN ??
		`src-tauri/target/debug/deckmark${process.platform === 'win32' ? '.exe' : ''}`
);
const output = process.env.MCP_NO_WINDOW_OUTPUT ? resolve(process.env.MCP_NO_WINDOW_OUTPUT) : null;

class CannotRun extends Error {}

const SWIFT_HELPER = `import CoreGraphics
import Foundation

guard CommandLine.arguments.count > 1, let pid = Int(CommandLine.arguments[1]) else {
    fputs("usage: window-list <pid>\\n", stderr)
    exit(2)
}
guard let list = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]] else {
    fputs("CGWindowListCopyWindowInfo returned no list\\n", stderr)
    exit(2)
}
var mine: [[String: Any]] = []
for window in list {
    if (window[kCGWindowOwnerPID as String] as? Int) == pid {
        mine.append([
            "layer": window[kCGWindowLayer as String] as? Int ?? -1,
            "name": window[kCGWindowName as String] as? String ?? ""
        ])
    }
}
let evidence: [String: Any] = ["total": list.count, "pid": pid, "windows": mine]
if let data = try? JSONSerialization.data(withJSONObject: evidence),
   let text = String(data: data, encoding: .utf8) {
    print(text)
}
`;

function hasTool(tool) {
	return spawnSync('which', [tool], { stdio: 'ignore' }).status === 0;
}

// The window ids that are direct children of the root window, from xwininfo.
function rootChildren() {
	const text = execFileSync('xwininfo', ['-root', '-children'], { encoding: 'utf8' });
	return new Set(
		text
			.split('\n')
			.map((line) => line.match(/^\s+(0x[0-9a-fA-F]+)/)?.[1])
			.filter(Boolean)
	);
}

function macosWindows(pid, temp) {
	const helper = join(temp, 'window-list.swift');
	writeFileSync(helper, SWIFT_HELPER);
	let text;
	try {
		text = execFileSync('xcrun', ['swift', helper, String(pid)], { encoding: 'utf8' });
	} catch (error) {
		try {
			text = execFileSync('swift', [helper, String(pid)], { encoding: 'utf8' });
		} catch {
			throw new CannotRun(`the Swift window helper did not run: ${error.message}`);
		}
	}
	const evidence = JSON.parse(text.trim().split('\n').pop());
	if (evidence.total === 0) {
		throw new CannotRun('the window list of the session is empty; the check cannot see any window');
	}
	return { tool: 'CGWindowListCopyWindowInfo', total: evidence.total, windows: evidence.windows };
}

function linuxWindows(pid, before) {
	if (!process.env.DISPLAY) {
		throw new CannotRun(
			'DISPLAY is not set; run the check under the X server of the leg (xvfb-run)'
		);
	}
	if (hasTool('xdotool')) {
		// xdotool search exits 1 when no window matches: that is the pass case.
		const result = spawnSync('xdotool', ['search', '--pid', String(pid)], { encoding: 'utf8' });
		if (result.error) throw new CannotRun(`xdotool did not run: ${result.error.message}`);
		const windows = result.stdout.trim() ? result.stdout.trim().split('\n') : [];
		return { tool: 'xdotool search --pid', windows };
	}
	if (hasTool('xwininfo')) {
		if (!before) {
			throw new CannotRun('the xwininfo path needs a before snapshot on a dedicated display');
		}
		const after = rootChildren();
		const windows = [...after].filter((id) => !before.has(id));
		return { tool: 'xwininfo -root -children diff', windows };
	}
	throw new CannotRun(
		'neither xdotool nor xwininfo is installed on this leg; the check cannot run here'
	);
}

const temp = mkdtempSync(join(tmpdir(), 'mcp-no-window-'));
let child = null;
let exitCode;

try {
	if (!existsSync(binary)) throw new CannotRun(`the binary does not exist: ${binary}`);
	const root = join(temp, 'root');
	const dataDir = join(temp, 'data');
	mkdirSync(join(root, 'notes'), { recursive: true });
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(join(root, 'notes', 'guide.md'), '# Guide\n');

	// On Linux with the xwininfo path, snapshot the root children before the
	// server starts: the display must be dedicated to this check.
	let before = null;
	if (process.platform === 'linux' && !hasTool('xdotool') && hasTool('xwininfo')) {
		if (!process.env.DISPLAY) {
			throw new CannotRun('DISPLAY is not set; run the check under xvfb-run');
		}
		before = rootChildren();
	}

	child = spawn(binary, ['--mcp', '--root', root], {
		env: { ...process.env, MDSH_AGENT_DATA_DIR: dataDir },
		stdio: ['pipe', 'pipe', 'pipe']
	});
	let spawnError = null;
	child.on('error', (error) => {
		spawnError = error;
	});

	// The initialize handshake proves the process under test is the MCP server.
	let buffer = '';
	let handshake = false;
	child.stdout.on('data', (chunk) => {
		buffer += chunk.toString();
		const lines = buffer.split('\n');
		buffer = lines.pop() ?? '';
		for (const line of lines) {
			if (!line.trim()) continue;
			try {
				const value = JSON.parse(line);
				if (value.id === 1 && value.result) handshake = true;
			} catch {
				// A non-JSON line on stdout would break the contract itself.
			}
		}
	});
	child.stdin.write(
		`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`
	);

	const deadline = Date.now() + 10000;
	while (!handshake && !spawnError && Date.now() < deadline) {
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
	}
	if (spawnError) throw new CannotRun(`the binary did not start: ${spawnError.message}`);
	if (!handshake) throw new CannotRun('the server did not answer initialize within 10 s');

	// Give a window time to appear after the handshake, then read the list.
	await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));

	const pid = child.pid;
	let evidence;
	if (process.platform === 'darwin') {
		evidence = macosWindows(pid, temp);
	} else if (process.platform === 'linux') {
		evidence = linuxWindows(pid, before);
	} else {
		throw new CannotRun(`no window check is implemented on ${process.platform}`);
	}
	const windows = evidence.windows ?? [];
	exitCode = windows.length === 0 ? 0 : 1;
	const report = {
		binary,
		pid,
		platform: process.platform,
		tool: evidence.tool,
		total: evidence.total ?? null,
		windows,
		result: exitCode === 0 ? 'no window' : 'window found'
	};
	console.log(JSON.stringify(report));
	if (output) {
		mkdirSync(output, { recursive: true });
		writeFileSync(join(output, 'mcp-no-window.json'), `${JSON.stringify(report, null, 2)}\n`);
	}
} catch (error) {
	if (error instanceof CannotRun) {
		console.error(`mcp-no-window: ${error.message}`);
		exitCode = 2;
	} else {
		throw error;
	}
} finally {
	// Stop only the process this script started.
	if (child) {
		child.kill('SIGTERM');
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
	}
	rmSync(temp, { recursive: true, force: true });
}

process.exit(exitCode);
