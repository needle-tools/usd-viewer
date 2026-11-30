import {createServer} from 'node:http';
import {test, expect} from './test';
import {openAppMenu} from './workbench-menus';

const viewerPath = '/?viewer=three&render=basic&file=%2Ftest-fixtures%2Fcoverage%2Fusd-lessons%2Fvelocity-motion.usda#view';

test.describe('cross-site embedding', () => {
    for (const host of ['ordinary', 'isolated', 'delegated']) {
        test(`${host} host gets the appropriate viewer startup`, async ({page, baseURL}) => {
            const viewer = new URL(viewerPath, baseURL);
            const parent = createServer((_request, response) => {
                if (host !== 'ordinary') {
                    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
                    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
                }
                response.setHeader('Content-Type', 'text/html');
                const allow = host === 'isolated' ? '' : ' allow="cross-origin-isolated"';
                response.end(`<!doctype html><iframe title="USD Viewer" width="300" height="230" src="${viewer.href.replaceAll('&', '&amp;')}"${allow}></iframe>`);
            });
            await new Promise<void>(resolve => parent.listen(0, resolve));
            const port = (parent.address() as {port:number}).port;
            const runtimeRequests: string[] = [];
            const errors: string[] = [];
            page.on('pageerror', error => errors.push(error.message));
            page.on('request', request => {
                if (/\/viewer-startup\.js(?:\?|$)|\/usd\/bindings\/|\/usd-asset-cache-sw\.js(?:\?|$)|\/velocity-motion\.usda(?:\?|$)/.test(request.url())) {
                    runtimeRequests.push(request.url());
                }
            });
            try {
                // The app test server runs on 127.0.0.1. localhost is a
                // different site and both origins are secure loopbacks.
                await page.goto(`http://localhost:${port}/`);
                const embed = page.frameLocator('iframe');
                const open = embed.getByRole('link', {name:'Open in a new tab'});
                if (host === 'delegated') {
                    await expect.poll(() => embed.locator('html').evaluate(() => window.crossOriginIsolated)).toBe(true);
                    await expect.poll(() => embed.locator('html').evaluate(() => Boolean((window as any).__usdViewerLoaded))).toBe(true);
                    await expect(open).toBeHidden();
                } else {
                    await expect(open).toBeVisible();
                    await expect(open).toHaveAttribute('href', viewer.href);
                    await expect(open).toHaveAttribute('target', '_blank');
                    expect(runtimeRequests).toEqual([]);
                    if (host === 'ordinary') {
                        const [tab] = await Promise.all([page.waitForEvent('popup'), open.click()]);
                        try {
                            await expect.poll(() => tab.evaluate(() => Boolean((window as any).__usdViewerLoaded))).toBe(true);
                            expect(new URL(tab.url()).searchParams.get('file')).toEqual(viewer.searchParams.get('file'));
                            expect(new URL(tab.url()).hash).toBe('#view');
                        } finally {
                            await tab.close();
                        }
                    }
                }
                expect(errors).toEqual([]);
            } finally {
                await page.goto('about:blank');
                await new Promise<void>((resolve, reject) => {
                    parent.close(error => error ? reject(error) : resolve());
                    parent.closeAllConnections();
                });
            }
        });
    }

    test('embed fallback preview keeps the URL theme when opening the viewer', async ({page, baseURL}) => {
        const viewer = new URL(viewerPath, baseURL);
        viewer.searchParams.set('theme', 'dark');
        const preview = new URL(viewer);
        preview.searchParams.set('embedFallback', '1');

        await page.addInitScript(() => localStorage.setItem('needle-usd-theme', JSON.stringify('light')));
        await page.goto(preview.href);
        expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(page.getByRole('heading', {name:'USD Studio'})).toBeVisible();
        const open = page.getByRole('link', {name:'Open in a new tab'});
        await expect(open).toBeVisible();
        await expect(open).toHaveAttribute('href', viewer.href);

        const [tab] = await Promise.all([page.waitForEvent('popup'), open.click()]);
        try {
            await expect.poll(() => tab.evaluate(() => Boolean((window as any).__usdViewerLoaded))).toBe(true);
            expect(tab.url()).toBe(viewer.href);
            await expect(tab.locator('html')).toHaveAttribute('data-theme', 'dark');
            expect(await tab.evaluate(() => JSON.parse(localStorage.getItem('needle-usd-theme')!))).toBe('light');

            await openAppMenu(tab, 'view');
            await tab.getByRole('combobox', {name:'Color theme'}).selectOption('light');
            await expect(tab.locator('html')).toHaveAttribute('data-theme', 'light');
            expect(new URL(tab.url()).searchParams.has('theme')).toBe(false);
        } finally {
            await tab.close();
        }
    });
});
