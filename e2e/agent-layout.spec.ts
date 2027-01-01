import { expect, test } from '@playwright/test';
import { mockAgentBridge } from './agent-helpers';
import { createFirstFile, resetAppState, writeSourceContent } from './helpers';
import { barCases, barDefects, setBarCase } from './layout-helpers';

// The top bar keeps one row and a whole title with the controls of agent
// changes, and the Stop button is a full target (issues #1031 and #1046).
// Serve a Desktop build and set AGENT_DESKTOP=1, as for the other agent specs.
test.skip(process.env.AGENT_DESKTOP !== '1', 'Requires a Desktop build and AGENT_DESKTOP=1.');
test.use({ reducedMotion: 'reduce' });

for (const locale of ['fr', 'en'] as const)
	for (const mode of ['source', 'wysiwyg', 'read'] as const)
		test(`the agent controls keep one top bar row in ${mode}, ${locale}`, async ({
			page
		}, info) => {
			test.slow();
			const mock = await mockAgentBridge(page);
			await resetAppState(page);
			await createFirstFile(page);
			await page.evaluate((value) => localStorage.setItem('mdsh:locale', value), locale);
			await page.reload();
			await expect(page.locator('#app-toolbar input')).toBeVisible();
			await writeSourceContent(page, '# Plan\n\n## Step\n\nFirst line.\n\nSecond line.');
			await mock.deliverAction(
				'edit-text',
				{ before: 'First line.', after: 'Changed line.' },
				{ level: 'collaborate' }
			);
			await page.locator(`button[data-mode="${mode}"]`).click();
			const toggle = page.getByTestId('agent-changes-toggle');
			await expect(toggle).toBeVisible();
			await mock.deliverAction(
				'edit-text',
				{ before: 'Second line.', after: 'Another line.' },
				{ level: 'suggest' }
			);
			await expect(page.getByTestId('agent-stop-button')).toBeVisible();
			const results: Record<string, string[]> = {};
			for (const item of barCases()) {
				if (!(await setBarCase(page, item))) continue;
				const name = `${item.width}${item.sidebar ? ' sidebar' : ''}${item.outline ? ' outline' : ''}`;
				const defects = await barDefects(page, [
					'#app-toolbar',
					'#app-statusbar',
					'[data-testid="agent-live-bar"]'
				]);
				const { height } = (await page.locator('#app-toolbar').boundingBox())!;
				if (height > 57) defects.push(`top bar of ${height} px`);
				for (const id of ['toggle', 'previous', 'next'])
					if (!(await page.getByTestId(`agent-changes-${id}`).isVisible()))
						defects.push(`no ${id} control`);
				results[name] = defects;
				if (process.env.BAR_SHOTS)
					await page.screenshot({
						path: `${process.env.BAR_SHOTS}/agent-${mode}-${locale}-${name}.png`.replaceAll(
							' ',
							'-'
						)
					});
			}
			await info.attach('agent-bars.json', {
				body: JSON.stringify(results, null, 2),
				contentType: 'application/json'
			});
			expect(Object.fromEntries(Object.entries(results).filter(([, list]) => list.length))).toEqual(
				{}
			);
		});
