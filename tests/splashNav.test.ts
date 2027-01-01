import assert from 'node:assert/strict';
import test from 'node:test';
import {
	getTopNavItems,
	type SplashSidebarEntry,
} from '../src/lib/splashNav.ts';

test('getTopNavItems maps sidebar links and nested groups without mutating input', () => {
	const webappsAttrs = { target: '_blank', rel: 'noopener noreferrer' };
	const sidebar: SplashSidebarEntry[] = [
		{
			type: 'group',
			label: 'Get Started',
			entries: [
				{ type: 'group', label: 'Empty Sub', entries: [] },
				{
					type: 'group',
					label: 'Nested',
					entries: [{ type: 'link', label: 'Choose your setup', href: '/get-started/' }],
				},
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

test('getTopNavItems distinguishes external URLs, new-tab internal links, and non-http hrefs', () => {
	const sidebar: SplashSidebarEntry[] = [
		{ type: 'link', label: 'External Same Tab', href: 'https://example.com/docs' },
		{ type: 'link', label: 'Internal New Tab', href: '/guide/', attrs: { target: '_blank' } },
		{ type: 'link', label: 'Anchor', href: '#section' },
		{ type: 'link', label: 'Email', href: 'mailto:info@sciget.org' },
	];

	const items = getTopNavItems(sidebar);
	assert.deepEqual(
		items.map(({ label, isExternal, opensInNewTab }) => ({ label, isExternal, opensInNewTab })),
		[
			{ label: 'External Same Tab', isExternal: true, opensInNewTab: false },
			{ label: 'Internal New Tab', isExternal: true, opensInNewTab: true },
			{ label: 'Anchor', isExternal: false, opensInNewTab: false },
			{ label: 'Email', isExternal: false, opensInNewTab: false },
		],
	);
});
