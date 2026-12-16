import { createServer } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';

// A local stream server for live captures. `quiet` is called when the capture has read every frame and the server has
// answered every command. A pong shows that the capture has read everything sent before the ping.
export async function streamServer(t, connected, { upgrade, quiet = () => {} } = {}) {
  const http = createServer();
  const ws = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  http.on('upgrade', (request, socket, head) => {
    if (upgrade) { upgrade(request, socket); return; }
    ws.handleUpgrade(request, socket, head, (peer) => {
      let pings = 0;
      const ping = () => { pings += 1; peer.ping(); };
      connected(peer, request);
      peer.on('message', ping);
      peer.on('pong', () => { pings -= 1; if (!pings) quiet(); });
      ping();
    });
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const peer of ws.clients) peer.terminate();
    await new Promise((resolve) => ws.close(resolve));
    http.closeAllConnections();
    await new Promise((resolve) => http.close(resolve));
  });
  const port = http.address().port;
  const seen = [];
  class LocalWebSocket extends WebSocket {
    constructor(url, options) {
      seen.push({ url, options });
      const fixed = new URL(url);
      super(`ws://127.0.0.1:${port}${fixed.pathname}${fixed.search}`, options);
    }
  }
  return { WebSocketImpl: LocalWebSocket, seen };
}
