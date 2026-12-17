import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { createApp, warmUpHome } from './app.mjs';

const app = createApp();
const apiOnly = process.argv.includes('--api-only');
const port = Number(process.env.PORT || (apiOnly ? 3001 : 3000));

if (!apiOnly && existsSync(new URL('../dist/index.html', import.meta.url))) {
  app.use('/assets/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
  });
  app.use('/*', serveStatic({ root: './dist' }));
}

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`LustWave server listening on http://127.0.0.1:${info.port}`);
  warmUpHome();
});
