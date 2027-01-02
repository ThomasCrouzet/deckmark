// A small page object for the embedded test WebDriver of DeckMark Desktop. It
// has the few Playwright methods that `benchmark-interactions.mjs` uses, so the
// same interaction clock runs in the native WebView. The times come from the
// page, so the WebDriver requests add nothing to them.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** @param {string} binary @param {number} port */
export async function openNativePage(binary, port) {
	const temp = mkdtempSync(join(tmpdir(), 'mdsh-native-page-'));
	const home = join(temp, 'home');
	mkdirSync(home, { recursive: true });
	const app = spawn(binary, [], {
		stdio: ['ignore', 'inherit', 'inherit'],
		env: {
			...process.env,
			RUST_BACKTRACE: '1',
			HOME: home,
			CFFIXED_USER_HOME: home,
			XDG_CONFIG_HOME: join(home, '.config'),
			XDG_DATA_HOME: join(home, '.local', 'share'),
			XDG_CACHE_HOME: join(home, '.cache'),
			APPDATA: join(home, 'AppData', 'Roaming'),
			LOCALAPPDATA: join(home, 'AppData', 'Local'),
			TAURI_WEBDRIVER_PORT: String(port)
		}
	});
	let session = '';

	/** @param {string} path @param {unknown} [body] @param {string} [method] */
	async function request(path, body, method = 'POST') {
		const response = await fetch(`http://127.0.0.1:${port}${path}`, {
			method,
			headers: { 'content-type': 'application/json' },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			signal: AbortSignal.timeout(120_000)
		});
		const data = await response.json();
		if (!response.ok || data.value?.error) throw new Error(JSON.stringify(data));
		return data.value;
	}

	/** @param {() => Promise<unknown>} check @param {string} label @param {number} timeout */
	async function until(check, label, timeout) {
		const deadline = Date.now() + timeout;
		let last;
		while (Date.now() < deadline) {
			if (app.exitCode !== null || app.signalCode !== null)
				throw new Error(`The app stopped during: ${label}`);
			try {
				if (await check()) return;
				last = undefined;
			} catch (error) {
				last = error;
			}
			await delay(100);
		}
		throw new Error(`Timeout: ${label}${last ? `: ${last}` : ''}`);
	}

	/** @param {Function} callback @param {unknown} [argument] */
	async function evaluate(callback, argument) {
		const result = await request(`/session/${session}/execute/async`, {
			script: `const done = arguments[arguments.length - 1];
				Promise.resolve().then(() => (${callback})(arguments[0])).then(
					(value) => done({ value: value === undefined ? null : value }),
					(error) => done({ failure: String(error && error.stack || error) })
				);`,
			args: [argument ?? null]
		});
		if (result?.failure) throw new Error(result.failure);
		return result?.value;
	}

	/** @param {string} selector */
	const locator = (selector) => {
		const waitFor = ({ timeout = 30_000 } = {}) =>
			until(
				() =>
					evaluate(
						(/** @type {string} */ input) =>
							(document.querySelector(input)?.getClientRects().length ?? 0) > 0,
						selector
					),
				selector,
				timeout
			);
		return {
			first: () => locator(selector),
			waitFor,
			click: async () => {
				await waitFor();
				await evaluate(
					(/** @type {string} */ input) =>
						/** @type {HTMLElement} */ (document.querySelector(input)).click(),
					selector
				);
			}
		};
	};

	async function close() {
		if (app.exitCode === null && app.signalCode === null) {
			app.kill();
			await Promise.race([once(app, 'exit'), delay(5_000)]);
		}
		rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
	}

	try {
		await until(
			async () => (await request('/status', undefined, 'GET')).ready === true,
			'WebDriver ready',
			120_000
		);
		const created = await request('/session', {
			capabilities: { alwaysMatch: { 'wdio:tauriServiceOptions': { windowLabel: 'main' } } }
		});
		session = created.sessionId;
		await request(`/session/${session}/timeouts`, { script: 90_000 });
		await request(`/session/${session}/window/rect`, { width: 1440, height: 1200 });
		return {
			name: String(created.capabilities.browserName),
			evaluate,
			locator,
			close,
			waitForTimeout: delay,
			async reload() {
				await evaluate(() => {
					Object.assign(window, { __beforeReload: true });
					setTimeout(() => location.reload(), 0);
				});
				await until(
					() => evaluate(() => !('__beforeReload' in window) && document.readyState === 'complete'),
					'reload',
					60_000
				);
			}
		};
	} catch (error) {
		await close();
		throw error;
	}
}
