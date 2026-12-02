import http from "node:http";
import { createHandler, type HandlerOptions } from "./handler";

export { createHandler } from "./handler";

export function listen(opts: { port?: number; host?: string } & HandlerOptions = {}): Promise<http.Server> {
  const server = http.createServer(createHandler(opts));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 8090, opts.host ?? "127.0.0.1", () => resolve(server));
  });
}
