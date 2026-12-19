# sciget.org

Source for the [sciget.org](https://sciget.org) website. Built with [Astro](https://astro.build) + [Starlight](https://starlight.astro.build).

## Local development

Requires Node 22+ and pnpm.

```bash
pnpm install
pnpm dev          # http://localhost:4321
pnpm build        # production build → dist/
pnpm preview      # serve the production build locally
```

## Project structure

```
.
├── astro.config.mjs        # Starlight config: sidebar, integrations, site URL
├── public/                 # Static assets served as-is (favicons, docs images, videos)
├── src/
│   ├── assets/             # Images processed by Astro's image pipeline
│   ├── content/
│   │   └── docs/           # Markdown / MDX content (each file is a route)
│   ├── content.config.ts   # Starlight content collection schema
│   └── styles/
│       └── custom.css      # Project-specific styles (loaded via Starlight customCss)
```

## Content

- **Landing**: `src/content/docs/index.mdx` (uses `template: splash`).
- **Docs pages**: any `.md` / `.mdx` file under `src/content/docs/` is a route.

### Webapp catalogues

Each build checks the [webapp directory](https://webapps.sciget.org/) for new
catalogues at `https://<id>apps.sciget.org/`. The homepage and Metrics page share
the app lists from each catalogue’s `analytics.json`. If a feed is unavailable,
the homepage keeps the link and omits its count.

To give a new catalogue a permanent card, add its entry to
`src/config/webapp-catalogs.json` and a 720 × 480 WebP to `public/images/research/`.
This also includes Sciget-hosted catalogues in the nightly GA4 report.

## Deployment

The site deploys to **Cloudflare Pages** from `main`. Build settings:

- Framework preset: **Astro**
- Build command: `pnpm build`
- Build output directory: `dist`
- `NODE_VERSION=24` (matches `.github/workflows/build.yml`)
