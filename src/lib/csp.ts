import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';

const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const STYLE_TAG_RE = /<style\b([^>]*)>([\s\S]*?)<\/style>/gi;
const HEAD_OPEN_RE = /<head\b[^>]*>/i;
const DOCTYPE_RE = /<!doctype\s+html>/i;
const META_CSP_RE = /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i;
const META_REFRESH_RE = /<meta\b[^>]*http-equiv=["']refresh["'][^>]*>/i;
const NON_EXEC_SCRIPT_TYPE_RE = /\btype\s*=\s*(?:"(?:application\/(?:ld\+)?json)"|'(?:application\/(?:ld\+)?json)'|application\/(?:ld\+)?json\b)/i;

export function sha256Hash(content: string): string {
	const digest = createHash('sha256').update(content, 'utf8').digest('base64');
	return `'sha256-${digest}'`;
}

export function extractInlineHashes(html: string): {
	scriptHashes: string[];
	styleHashes: string[];
} {
	const scriptHashes = new Set<string>();
	const styleHashes = new Set<string>();

	for (const match of html.matchAll(SCRIPT_TAG_RE)) {
		const attrs = match[1] ?? '';
		const body = match[2] ?? '';
		if (!body.length || /\bsrc\s*=/i.test(attrs) || NON_EXEC_SCRIPT_TYPE_RE.test(attrs)) {
			continue;
		}
		scriptHashes.add(sha256Hash(body));
	}

	for (const match of html.matchAll(STYLE_TAG_RE)) {
		const body = match[2] ?? '';
		if (!body.length) continue;
		styleHashes.add(sha256Hash(body));
	}

	return {
		scriptHashes: [...scriptHashes],
		styleHashes: [...styleHashes],
	};
}

export function normalizeRoutePath(relativeHtmlPath: string): string {
	const posix = relativeHtmlPath.split(sep).join('/');
	if (posix === 'index.html') return '/';
	if (posix.endsWith('/index.html')) return `/${posix.slice(0, -'index.html'.length)}`;
	return `/${posix}`;
}

export function buildCspForPage(routePath: string, html: string): string {
	const { scriptHashes, styleHashes } = extractInlineHashes(html);
	const isRedirectStub = META_REFRESH_RE.test(html) && scriptHashes.length === 0 && styleHashes.length === 0;
	if (isRedirectStub) {
		return "default-src 'none'; base-uri 'self'; object-src 'none'; form-action 'none'";
	}

	const isSponsor = routePath === '/sponsor/' || routePath.startsWith('/sponsor/');
	const isMetrics = routePath === '/metrics/' || routePath.startsWith('/metrics/');
	const isPlay = routePath === '/get-started/play/' || routePath.startsWith('/get-started/play/');

	const scriptSrc = ["'self'", "'wasm-unsafe-eval'", ...scriptHashes];
	const imgSrc = ["'self'", 'data:'];
	const connectSrc = ["'self'"];
	const frameSrc: string[] = [];

	// GA4 is intentionally excluded on /sponsor/ so zero third-party scripts run on the donation page.
	if (!isSponsor) {
		scriptSrc.push('https://www.googletagmanager.com');
		imgSrc.push('https://*.google-analytics.com', 'https://*.googletagmanager.com');
		connectSrc.push(
			'https://*.google-analytics.com',
			'https://*.analytics.google.com',
			'https://*.googletagmanager.com',
		);
	}

	if (isMetrics) {
		imgSrc.push('https://img.shields.io');
		connectSrc.push(
			'https://api.github.com',
			'https://neurodesk.org',
			'https://stats.uptimerobot.com',
		);
		frameSrc.push('https://neurodesk.github.io');
	}

	if (isPlay) {
		connectSrc.push('https://play-australia.sciget.org');
	}

	if (isSponsor) {
		frameSrc.push('https://donorbox.org');
	}

	const styleSrcElem = ["'self'", ...styleHashes];
	const directives = [
		"default-src 'self'",
		`script-src ${scriptSrc.join(' ')}`,
		`style-src-elem ${styleSrcElem.join(' ')}`,
		"style-src-attr 'unsafe-inline'",
		`img-src ${imgSrc.join(' ')}`,
		"font-src 'self' data:",
		"media-src 'self'",
		"worker-src 'self'",
		`connect-src ${connectSrc.join(' ')}`,
		`frame-src ${frameSrc.length ? frameSrc.join(' ') : "'none'"}`,
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'self'",
	];

	return directives.join('; ');
}

function escapeAttr(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

export function injectCspMeta(html: string, csp: string): string {
	const tag = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">`;
	if (META_CSP_RE.test(html)) {
		return html.replace(META_CSP_RE, tag);
	}
	if (HEAD_OPEN_RE.test(html)) {
		return html.replace(HEAD_OPEN_RE, (match) => `${match}${tag}`);
	}
	if (DOCTYPE_RE.test(html)) {
		return html.replace(DOCTYPE_RE, (match) => `${match}${tag}`);
	}
	throw new Error('Could not inject CSP meta tag: HTML document has no <head> or <!doctype html>');
}

function walkHtmlFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) {
			walkHtmlFiles(fullPath, out);
		} else if (entry.name.endsWith('.html')) {
			out.push(fullPath);
		}
	}
	return out;
}

export function applyCspToDist(distDir: string): number {
	const htmlFiles = walkHtmlFiles(distDir);
	for (const file of htmlFiles) {
		const html = readFileSync(file, 'utf8');
		const routePath = normalizeRoutePath(relative(distDir, file));
		const csp = buildCspForPage(routePath, html);
		writeFileSync(file, injectCspMeta(html, csp), 'utf8');
	}
	return htmlFiles.length;
}

export function cspIntegration(): AstroIntegration {
	return {
		name: 'sciget-csp',
		hooks: {
			'astro:build:done': ({ dir, logger }) => {
				const distDir = fileURLToPath(dir);
				const count = applyCspToDist(distDir);
				logger.info(`Injected build-hashed CSP meta tags into ${count} HTML files.`);
			},
		},
	};
}
