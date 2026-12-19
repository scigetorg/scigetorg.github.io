import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

test('buildCspForPage emits minimal default-src none for meta-refresh redirect stubs', () => {
	const redirectHtml = '<!doctype html><head><meta http-equiv="refresh" content="0;url=/sponsor/"></head>';
	const csp = buildCspForPage('/donate/', redirectHtml);
	assert.equal(csp, "default-src 'none'; base-uri 'self'; object-src 'none'; form-action 'none'");
});

test('injectCspMeta inserts CSP meta immediately after <head> and replaces existing CSP meta idempotently', () => {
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
});
