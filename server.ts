// Thin custom server: Next's route handlers cannot take over a socket, so the shell WebSocket bridge hooks the
// 'upgrade' event of the one http.Server that already serves the whole app. Everything else is stock Next.
import http from 'node:http';
import next from 'next';
const dev = process.env.NODE_ENV !== 'production';
const port = Number(process.env.PORT) || 3000;
const app = next({ dev, port });
const handle = app.getRequestHandler();
void app.prepare().then(async () => {
  // Imported after prepare() so Next has loaded .env.local before the db module reads its settings.
  const { attachShellWebSocket } = await import('./src/lib/range-runtime/shellBridge');
  const server = http.createServer((req, res) => void handle(req, res));
  attachShellWebSocket(server);
  server.listen(port, () => console.log(`> Ready on http://localhost:${port}`));
});
