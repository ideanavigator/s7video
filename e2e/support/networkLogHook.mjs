// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Test-only network log (S7V-019). `pnpm e2e` loads it into every Node process the dev server
// starts (`NODE_OPTIONS=--import`), and it appends one JSON line per outbound connection or request
// to `$S7VIDEO_E2E_NETWORK_LOG`. Queries and fragments are dropped so tokens never reach the log.
import * as NodeDiagnosticsChannel from "node:diagnostics_channel";
import * as NodeFS from "node:fs";

const logFile = process.env.S7VIDEO_E2E_NETWORK_LOG;

function withoutQuery(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/, 1)[0];
  }
}

if (logFile) {
  const command = process.argv.slice(1).join(" ").slice(0, 200);
  const write = (entry) => {
    const line = { at: Date.now(), pid: process.pid, process: command, ...entry };
    NodeFS.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
  };
  // Proves the hook ran in this process, so an empty log means "no requests", not "not recorded".
  write({ kind: "process" });

  NodeDiagnosticsChannel.subscribe("undici:request:create", ({ request }) => {
    write({ kind: "fetch", url: withoutQuery(`${request.origin}${request.path}`) });
  });
  NodeDiagnosticsChannel.subscribe("http.client.request.start", ({ request }) => {
    const host = request.getHeader("host") ?? request.host ?? "unknown";
    write({ kind: "http", url: withoutQuery(`${request.protocol}//${host}${request.path}`) });
  });
  // Every TCP client socket, including TLS, WebSocket and raw connections the two above miss.
  NodeDiagnosticsChannel.subscribe("net.client.socket", ({ socket }) => {
    socket.once("lookup", (error, address, _family, host) => {
      write({ kind: "dns", host, address: error ? null : address });
    });
    socket.once("connect", () => {
      write({ kind: "connect", host: socket.remoteAddress ?? "unknown", port: socket.remotePort });
    });
  });
}
