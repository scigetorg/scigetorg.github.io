import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import bundledCatalogs from '../src/config/webapp-catalogs.json' with { type: 'json' };
import {
	WEBAPP_HUB,
	loadAppDownloads,
	loadWebappMetrics,
	nextLinkUrl,
	parseWebappAnalyticsFeed,
	summarizeReleases,
	type WebappCatalogSource,
} from '../src/lib/metricsFeeds.ts';

test('the homepage retains all illustrated catalogue links when the hub and feeds are offline', async () => {
	const { catalogs } = await loadWebappMetrics(undefined, async () => new Response('', { status: 503 }));
	assert.equal(new Set(catalogs.map((c) => c.id)).size, bundledCatalogs.length);
	for (const { id, host, image } of bundledCatalogs) {
		const catalog = catalogs.find((c) => c.id === id);
		assert.equal(catalog?.url, `https://${host}/`);
		assert.equal(catalog?.unavailable, true);
		assert.ok(existsSync(new URL(`../public/images/research/${image}.webp`, import.meta.url)));
	}
});

test('the hub can introduce a new catalogue once, without replacing known links or redirecting fetches', async () => {
	const requests: string[] = [];
	const hub = `
		<a data-catalog-id="physics" href="https://physicsapps.sciget.org/"><h3>Physics Webapps</h3></a>
		<a href="https://physicsapps.sciget.org/" data-catalog-id="physics"><h3>Duplicate</h3></a>
		<a data-catalog-id="dental" href="https://dentalapps.sciget.org/"><h3>Replacement</h3></a>
		<a data-catalog-id="other" href="https://otherapps.sciget.org.example.com/"><h3>Other</h3></a>
		<a data-catalog-id="bad.path" href="https://bad.pathapps.sciget.org/"><h3>Other</h3></a>
	`;
	const { catalogs } = await loadWebappMetrics(undefined, async (input, init) => {
		requests.push(String(input));
		if (init?.redirect !== 'error') return new Response('', { status: 302 });
		if (String(input) === WEBAPP_HUB) return new Response(hub);
		return Response.json({ apps: [{ path: 'sample', title: 'Example', users: 0 }] });
	});
	assert.deepEqual(requests, [
		WEBAPP_HUB,
		...bundledCatalogs.map(({ host }) => `https://${host}/analytics.json`),
		'https://physicsapps.sciget.org/analytics.json',
	]);
	assert.equal(catalogs.find((c) => c.id === 'dental')?.label, 'Dental');
	assert.equal(catalogs.at(-1)?.label, 'Physics');
	assert.equal(catalogs.at(-1)?.apps.length, 1);
});

const MSK_SOURCE: WebappCatalogSource = {
	id: 'msk',
	label: 'Musculoskeletal',
	host: 'mskapps.sciget.org',
	analyticsUrl: 'https://mskapps.sciget.org/analytics.json',
	scigetHosted: true,
};

const MICROSCOPY_SOURCE: WebappCatalogSource = {
	id: 'microscopy',
	label: 'Microscopy',
	host: 'microscopyapps.sciget.org',
	analyticsUrl: 'https://microscopyapps.sciget.org/analytics.json',
	scigetHosted: true,
};

test('parseWebappAnalyticsFeed validates, deduplicates, and sorts apps and countries', () => {
	const parsed = parseWebappAnalyticsFeed(
		{
			generatedAt: '2026-11-25T08:58:44.322Z',
			source: 'Google Analytics 4',
			periodDays: 30,
			unavailable: false,
			totals: { users: 978, pageViews: 1178 },
			countries: [
				{ code: 'au', name: 'Australia', users: 14 },
				{ code: 'US', name: 'United States', users: 102 },
				{ code: 'BAD', name: 'Invalid', users: 50 },
				{ code: 'DE', name: 'Germany', users: 0 },
			],
			apps: [
				{ id: 'seedseg', path: 'seedseg', title: 'SeedSeg', users: 15, pageViews: 18 },
				{ id: 'musclemap', path: 'musclemap', title: 'MuscleMap', users: 885, pageViews: 1043 },
				{ id: 'dup', path: 'seedseg', title: 'Duplicate', users: 999, pageViews: 999 },
				{ id: 'bad', path: '../escape', title: 'Bad Path', users: 100, pageViews: 100 },
				{ id: 'empty', path: 'empty-title', title: '   ', users: 10, pageViews: 10 },
				{ id: 'ctrl', path: 'ctrl-title', title: 'Bad\nTitle', users: 10, pageViews: 10 },
				{ id: 'long', path: 'long-title', title: 'x'.repeat(201), users: 10, pageViews: 10 },
			],
		},
		MSK_SOURCE,
	);

	assert.equal(parsed.unavailable, false);
	assert.equal(parsed.url, 'https://mskapps.sciget.org/');
	assert.deepEqual(
		parsed.apps.map((a) => ({ path: a.path, url: a.url, users: a.users })),
		[
			{ path: 'musclemap', url: 'https://mskapps.sciget.org/musclemap/', users: 885 },
			{ path: 'seedseg', url: 'https://mskapps.sciget.org/seedseg/', users: 15 },
		],
	);
	assert.deepEqual(parsed.countries, [
		{ code: 'US', name: 'United States', users: 102 },
		{ code: 'AU', name: 'Australia', users: 14 },
	]);
});

test('loadWebappMetrics degrades per catalogue when one feed fails', async () => {
	const fakeFetch: typeof fetch = async (input) => {
		const url = String(input);
		if (url === MSK_SOURCE.analyticsUrl) {
			return new Response(
				JSON.stringify({
					generatedAt: '2026-11-25T08:00:00Z',
					source: 'Google Analytics 4',
					periodDays: 30,
					unavailable: false,
					totals: { users: 50, pageViews: 80 },
					countries: [],
					apps: [{ id: 'musclemap', path: 'musclemap', title: 'MuscleMap', users: 50, pageViews: 80 }],
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } },
			);
		}
		return new Response('boom', { status: 503 });
	};

	const payload = await loadWebappMetrics([MSK_SOURCE, MICROSCOPY_SOURCE], fakeFetch);
	assert.equal(payload.generatedAt, '2026-11-25T08:00:00Z');
	assert.equal(payload.catalogs[0].unavailable, false);
	assert.equal(payload.catalogs[0].totals.users, 50);
	assert.equal(payload.catalogs[1].unavailable, true);
	assert.deepEqual(payload.catalogs[1].apps, []);
});

test('nextLinkUrl parses GitHub API pagination and rejects other origins', () => {
	assert.equal(
		nextLinkUrl(
			'<https://api.github.com/repos/scigetorg/neurodesk-app/releases?per_page=100&page=2>; rel="next", <https://api.github.com/repos/scigetorg/neurodesk-app/releases?per_page=100&page=3>; rel="last"',
		),
		'https://api.github.com/repos/scigetorg/neurodesk-app/releases?per_page=100&page=2',
	);
	assert.equal(nextLinkUrl('<https://evil.example/page=2>; rel="next"'), null);
	assert.equal(nextLinkUrl('<https://user:pass@api.github.com/page=2>; rel="next"'), null);
	assert.equal(nextLinkUrl('<https://api.github.com:8443/page=2>; rel="next"'), null);
	assert.equal(nextLinkUrl('<https://api.github.com/page=1>; rel="prev"'), null);
	assert.equal(nextLinkUrl(null), null);
});

test('summarizeReleases skips drafts and prereleases, aggregates OS counts, and sorts chronologically', () => {
	const releases = summarizeReleases([
		{
			tag_name: 'v2.2.0',
			draft: false,
			prerelease: false,
			published_at: '2026-10-22T05:06:03Z',
			assets: [
				{ name: 'latest.yml', download_count: 500 },
				{ name: 'ScigetApp-Setup-Windows.exe', download_count: 10 },
				{ name: 'ScigetApp-Setup-Debian-x64.deb', download_count: 4 },
				{ name: 'ScigetApp-Setup-Fedora-arm64.rpm', download_count: 6 },
				{ name: 'ScigetApp-Setup-macOS-arm64.dmg', download_count: 15 },
				{ name: 'ScigetApp-macOS-x64.zip', download_count: 5 },
			],
		},
		{
			tag_name: 'v2.3.0-draft',
			draft: true,
			prerelease: false,
			published_at: '2026-11-01T00:00:00Z',
			assets: [{ name: 'ScigetApp-Setup-Windows.exe', download_count: 999 }],
		},
		{
			tag_name: 'v2.3.0',
			draft: false,
			prerelease: true,
			published_at: '2026-12-15T23:26:57Z',
			assets: [{ name: 'ScigetApp-Setup-Windows.exe', download_count: 0 }],
		},
		{
			tag_name: 'v2.1.0',
			draft: false,
			prerelease: false,
			published_at: '2026-10-09T07:11:02Z',
			assets: [{ name: 'NeurodeskApp-Setup-Windows.exe', download_count: 176 }],
		},
	]);

	assert.deepEqual(releases, [
		{
			tag: 'v2.1.0',
			publishedAt: '2026-10-09T07:11:02Z',
			windows: 176,
			linux: 0,
			macos: 0,
			total: 176,
		},
		{
			tag: 'v2.2.0',
			publishedAt: '2026-10-22T05:06:03Z',
			windows: 10,
			linux: 10,
			macos: 20,
			total: 40,
		},
	]);
});

test('loadAppDownloads follows pagination and falls back cleanly on errors', async () => {
	const seenAuth: Array<string | null> = [];
	const seenRedirects: Array<RequestRedirect | undefined> = [];
	const paginatedFetch: typeof fetch = async (input, init) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		seenAuth.push(headers.get('authorization'));
		seenRedirects.push(init?.redirect);
		if (!url.includes('page=2')) {
			return new Response(
				JSON.stringify([
					{
						tag_name: 'v2.0.0',
						draft: false,
						published_at: '2026-07-30T05:18:46Z',
						assets: [{ name: 'NeurodeskApp-Setup-Windows.exe', download_count: 100 }],
					},
				]),
				{
					status: 200,
					headers: {
						'Content-Type': 'application/json',
						Link: '<https://api.github.com/repos/scigetorg/neurodesk-app/releases?per_page=100&page=2>; rel="next"',
					},
				},
			);
		}
		return new Response(
			JSON.stringify([
				{
					tag_name: 'v1.0.0',
					draft: false,
					published_at: '2023-05-31T01:12:22Z',
					assets: [{ name: 'NeurodeskApp-Setup-macOS-arm64.dmg', download_count: 50 }],
				},
			]),
			{ status: 200, headers: { 'Content-Type': 'application/json' } },
		);
	};

	const ok = await loadAppDownloads({ fetchImpl: paginatedFetch, token: 'test-tok' });
	assert.equal(ok.unavailable, false);
	assert.deepEqual(ok.totals, { windows: 100, linux: 0, macos: 50, all: 150 });
	assert.deepEqual(ok.releases.map((r) => r.tag), ['v1.0.0', 'v2.0.0']);
	assert.deepEqual(seenAuth, ['Bearer test-tok', 'Bearer test-tok']);
	assert.deepEqual(seenRedirects, ['error', 'error']);

	const failingFetch: typeof fetch = async () => new Response('rate limited', { status: 403 });
	const fallback = await loadAppDownloads({ fetchImpl: failingFetch, token: '' });
	assert.equal(fallback.unavailable, true);
	assert.deepEqual(fallback.releases, []);
});

test('parseWebappAnalyticsFeed and loadWebappMetrics enforce size and entry bounds', async () => {
	const tooManyApps = Array.from({ length: 501 }, (_, i) => ({
		path: `app-${i}`,
		title: `App ${i}`,
		users: 1,
	}));
	assert.throws(
		() => parseWebappAnalyticsFeed({ apps: tooManyApps }, MSK_SOURCE),
		/exceeds maximum app count/,
	);

	const oversizedFetch: typeof fetch = async () =>
		new Response('{}', {
			status: 200,
			headers: { 'content-length': String(6 * 1024 * 1024) },
		});
	const payload = await loadWebappMetrics([MSK_SOURCE], oversizedFetch);
	assert.equal(payload.catalogs[0].unavailable, true);

	// Also enforce the byte bound on streamed bodies without a Content-Length header.
	const streamedOversizedFetch: typeof fetch = async () =>
		new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new Uint8Array(3 * 1024 * 1024));
					controller.enqueue(new Uint8Array(3 * 1024 * 1024));
					controller.close();
				},
			}),
			{ status: 200 },
		);
	const streamedPayload = await loadWebappMetrics([MSK_SOURCE], streamedOversizedFetch);
	assert.equal(streamedPayload.catalogs[0].unavailable, true);
});

test('loadAppDownloads does not follow off-origin pagination links or leak auth tokens', async () => {
	const requestedUrls: string[] = [];
	const maliciousNextFetch: typeof fetch = async (input) => {
		requestedUrls.push(String(input));
		return new Response(
			JSON.stringify([
				{
					tag_name: 'v2.0.0',
					draft: false,
					prerelease: false,
					published_at: '2026-07-30T05:18:46Z',
					assets: [{ name: 'ScigetApp-Setup-Windows.exe', download_count: 10 }],
				},
			]),
			{
				status: 200,
				headers: {
					'Content-Type': 'application/json',
					Link: '<https://evil.example/releases?page=2>; rel="next"',
				},
			},
		);
	};

	const result = await loadAppDownloads({ fetchImpl: maliciousNextFetch, token: 'secret-token' });
	assert.equal(result.unavailable, false);
	assert.equal(requestedUrls.length, 1);
	assert.equal(result.totals.all, 10);
});

test('loadAppDownloads marks payload unavailable when only drafts or prereleases exist', async () => {
	const draftOnlyFetch: typeof fetch = async () =>
		new Response(
			JSON.stringify([
				{
					tag_name: 'v3.0.0-rc1',
					draft: false,
					prerelease: true,
					published_at: '2026-12-01T00:00:00Z',
					assets: [{ name: 'ScigetApp-Setup-Windows.exe', download_count: 5 }],
				},
			]),
			{ status: 200, headers: { 'Content-Type': 'application/json' } },
		);

	const result = await loadAppDownloads({ fetchImpl: draftOnlyFetch, token: '' });
	assert.equal(result.unavailable, true);
	assert.deepEqual(result.releases, []);
});
