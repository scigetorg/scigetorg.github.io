import assert from 'node:assert/strict';
import test from 'node:test';
import {
	findFirstSidebarLink,
	getTopNavItems,
	isExternalHref,
	type SplashSidebarEntry,
} from '../src/lib/splashNav.ts';

test('isExternalHref detects http and https URLs only', () => {
	assert.equal(isExternalHref('https://webapps.sciget.org/'), true);
	assert.equal(isExternalHref('http://example.com'), true);
	assert.equal(isExternalHref('/applications/'), false);
	assert.equal(isExternalHref('#section'), false);
});

test('findFirstSidebarLink descends recursively through nested groups', () => {
	const entries: SplashSidebarEntry[] = [
		{ type: 'group', label: 'Empty', entries: [] },
		{
			type: 'group',
			label: 'Nested',
			entries: [{ type: 'link', label: 'Deep Link', href: '/deep/' }],
		},
		{ type: 'link', label: 'Later', href: '/later/' },
	];

	assert.equal(findFirstSidebarLink(entries)?.href, '/deep/');
	assert.equal(findFirstSidebarLink([{ type: 'group', label: 'Empty', entries: [] }]), undefined);
});

test('getTopNavItems maps sidebar links and groups without mutating input', () => {
	const webappsAttrs = { target: '_blank', rel: 'noopener noreferrer' };
	const sidebar: SplashSidebarEntry[] = [
		{
			type: 'group',
			label: 'Get Started',
			entries: [
				{ type: 'link', label: 'Choose your setup', href: '/get-started/' },
				{ type: 'link', label: 'Play', href: '/get-started/play/' },
			],
		},
		{ type: 'link', label: 'Applications', href: '/applications/' },
		{
			type: 'link',
			label: 'Webapps',
			href: 'https://webapps.sciget.org/',
			attrs: webappsAttrs,
		},
		{ type: 'group', label: 'Empty Group', entries: [] },
		{
			type: 'group',
			label: 'About',
			entries: [
				{ type: 'link', label: 'About SCIGET', href: '/about/' },
				{ type: 'link', label: 'Metrics', href: '/metrics/' },
			],
		},
	];

	const items = getTopNavItems(sidebar);
	assert.deepEqual(items, [
		{
			label: 'Get Started',
			href: '/get-started/',
			isExternal: false,
			opensInNewTab: false,
			attrs: {},
		},
		{
			label: 'Applications',
			href: '/applications/',
			isExternal: false,
			opensInNewTab: false,
			attrs: {},
		},
		{
			label: 'Webapps',
			href: 'https://webapps.sciget.org/',
			isExternal: true,
			opensInNewTab: true,
			attrs: { target: '_blank', rel: 'noopener noreferrer' },
		},
		{
			label: 'About',
			href: '/about/',
			isExternal: false,
			opensInNewTab: false,
			attrs: {},
		},
	]);

	// Returned attrs must be a shallow copy so callers cannot mutate Starlight's cached entries.
	items[2]!.attrs.rel = 'changed';
	assert.equal(webappsAttrs.rel, 'noopener noreferrer');
});
