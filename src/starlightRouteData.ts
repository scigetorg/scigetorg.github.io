import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import type { StarlightRouteData } from '@astrojs/starlight/route-data';

// A table of contents earns its column once there are at least this many
// headings to jump between. Below that it lists the page title and maybe one
// heading, which the reader can already see.
const MIN_TOC_HEADINGS = 2;

type TocItem = NonNullable<StarlightRouteData['toc']>['items'][number];

const countHeadings = (items: TocItem[]): number =>
	items.reduce(
		(sum, item) => sum + (item.slug === '_top' ? 0 : 1) + countHeadings(item.children),
		0
	);

export const onRequest = defineRouteMiddleware((context) => {
	const route = context.locals.starlightRoute;

	// Dropping the TOC also drops Starlight's `data-has-toc`, which removes the
	// right column on desktop and the "On this page" bar on mobile.
	if (route.toc && countHeadings(route.toc.items) < MIN_TOC_HEADINGS) {
		route.toc = undefined;
	}

	// Splash pages (homepage and 404) omit the desktop left sidebar rail, but
	// keeping `hasSidebar` enabled preserves Starlight's native mobile drawer
	// (including the theme toggle and social links in its footer). Desktop
	// layout resets in `src/styles/custom.css` hide `nav.sidebar` and restore
	// the splash content width and inline-start offset.
	if (route.entry.data.template === 'splash') {
		route.hasSidebar = true;
	}
});
