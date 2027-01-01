import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
	applyCspToDist,
	buildCspForPage,
	extractInlineHashes,
	injectCspMeta,
	normalizeRoutePath,
	sha256Hash,
} from '../src/lib/csp.ts';

test('normalizeRoutePath maps dist-relative HTML paths to canonical routes', () => {
	assert.equal(normalizeRoutePath('index.html'), '/');
	assert.equal(normalizeRoutePath('metrics/index.html'), '/metrics/');
	assert.equal(normalizeRoutePath('sponsor/index.html'), '/sponsor/');
	assert.equal(normalizeRoutePath('404.html'), '/404.html');
});

test('extractInlineHashes hashes inline scripts and styles while ignoring external and JSON scripts', () => {
	const html = `<!doctype html><html><head>
		<script src="/js/app.js"></script>
		<script type="application/ld+json">{"@type":"WebSite"}</script>
		<script>console.log("hi");</script>
		<script>console.log("hi");</script>
		<style>body{color:red}</style>
	</head><body></body></html>`;

	const { scriptHashes, styleHashes } = extractInlineHashes(html);
	assert.deepEqual(scriptHashes, [sha256Hash('console.log("hi");')]);
	assert.deepEqual(styleHashes, [sha256Hash('body{color:red}')]);
});

test('buildCspForPage scopes third-party origins per route and never allows script unsafe-inline', () => {
	const sampleHtml = '<html><head><script>window.x=1;</script><style>.a{}</style></head><body></body></html>';

	const homeCsp = buildCspForPage('/', sampleHtml);
	assert.ok(!homeCsp.includes("script-src 'self' 'unsafe-inline'"));
	assert.ok(homeCsp.includes("script-src 'self' 'wasm-unsafe-eval'"));
	assert.ok(homeCsp.includes(sha256Hash('window.x=1;')));
	assert.ok(homeCsp.includes('https://www.googletagmanager.com'));
	assert.ok(homeCsp.includes("frame-src 'none'"));
	assert.ok(!homeCsp.includes('https://donorbox.org'));
	assert.ok(!homeCsp.includes('https://stats.uptimerobot.com'));

	const metricsCsp = buildCspForPage('/metrics/', sampleHtml);
	assert.ok(metricsCsp.includes('frame-src https://neurodesk.github.io'));
	assert.ok(metricsCsp.includes('https://stats.uptimerobot.com'));
	assert.ok(metricsCsp.includes('https://img.shields.io'));

	const playCsp = buildCspForPage('/get-started/play/', sampleHtml);
	assert.ok(playCsp.includes('https://play-australia.sciget.org'));
	assert.ok(playCsp.includes("frame-src 'none'"));

	const sponsorCsp = buildCspForPage('/sponsor/', sampleHtml);
	assert.ok(sponsorCsp.includes('frame-src https://donorbox.org'));
	assert.ok(!sponsorCsp.includes('https://www.googletagmanager.com'));
	assert.ok(!sponsorCsp.includes('https://donorbox.org/widget.js'));
});

test('buildCspForPage emits minimal default-src none only for bare meta-refresh redirect stubs', () => {
	const redirectHtml = '<!doctype html><head><meta http-equiv="refresh" content="0;url=/sponsor/"></head>';
	const csp = buildCspForPage('/donate/', redirectHtml);
	assert.equal(csp, "default-src 'none'; base-uri 'self'; object-src 'none'; form-action 'none'");

	const scriptedRefreshHtml = '<!doctype html><head><meta http-equiv="refresh" content="5;url=/"><script>window.x=1;</script></head>';
	const scriptedCsp = buildCspForPage('/donate/', scriptedRefreshHtml);
	assert.ok(scriptedCsp.includes("default-src 'self'"));
	assert.ok(scriptedCsp.includes(sha256Hash('window.x=1;')));
});

test('injectCspMeta inserts CSP meta immediately after <head>, replaces idempotently, and rejects headless fragments', () => {
	const html = '<!doctype html><html><head><title>Test</title></head><body></body></html>';
	const once = injectCspMeta(html, "default-src 'self'");
	assert.equal(
		once,
		'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><title>Test</title></head><body></body></html>',
	);
	const twice = injectCspMeta(once, "default-src 'none'");
	assert.equal(
		twice,
		'<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><title>Test</title></head><body></body></html>',
	);
	const headless = '<!doctype html><title>Redirect</title><meta http-equiv="refresh" content="0;url=/">';
	assert.equal(
		injectCspMeta(headless, "default-src 'none'"),
		'<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><title>Redirect</title><meta http-equiv="refresh" content="0;url=/">',
	);
	assert.throws(() => injectCspMeta('<div>fragment</div>', "default-src 'none'"), /no <head> or <!doctype html>/);
});

test('applyCspToDist injects route-scoped CSP meta tags across a built dist directory', () => {
	const dir = mkdtempSync(join(tmpdir(), 'sciget-csp-dist-'));
	try {
		mkdirSync(join(dir, 'sponsor'), { recursive: true });
		mkdirSync(join(dir, 'donate'), { recursive: true });
		writeFileSync(
			join(dir, 'index.html'),
			'<!doctype html><html><head><script>initHome();</script></head><body></body></html>',
		);
		writeFileSync(
			join(dir, 'sponsor/index.html'),
			'<!doctype html><html><head><style>.donate{}</style></head><body></body></html>',
		);
		writeFileSync(
			join(dir, 'donate/index.html'),
			'<!doctype html><head><meta http-equiv="refresh" content="0;url=/sponsor/"></head>',
		);

		const count = applyCspToDist(dir);
		assert.equal(count, 3);

		const extractDirectives = (html: string): Map<string, Set<string>> => {
			const match = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
			assert.ok(match, 'expected injected CSP meta tag');
			return new Map(
				match[1].split(';').map((part) => {
					const [name, ...sources] = part.trim().split(/\s+/);
					return [name, new Set(sources)];
				}),
			);
		};

		const homeDirectives = extractDirectives(readFileSync(join(dir, 'index.html'), 'utf8'));
		assert.ok(homeDirectives.get('script-src')?.has(sha256Hash('initHome();')));
		assert.ok(homeDirectives.get('script-src')?.has('https://www.googletagmanager.com'));

		const sponsorDirectives = extractDirectives(readFileSync(join(dir, 'sponsor/index.html'), 'utf8'));
		assert.deepEqual([...(sponsorDirectives.get('frame-src') ?? [])], ['https://donorbox.org']);
		assert.ok(!sponsorDirectives.get('script-src')?.has('https://www.googletagmanager.com'));

		const donateHtml = readFileSync(join(dir, 'donate/index.html'), 'utf8');
		assert.ok(donateHtml.includes("content=\"default-src 'none'; base-uri 'self'; object-src 'none'; form-action 'none'\""));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
