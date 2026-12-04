import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { declareService, type Service } from "#lib/module/service.js";
import { httpPort, publicUrl } from "#lib/runtime/env.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("http");

export interface HttpRouteRequest {
  url: URL;
  raw: IncomingMessage;
}

export interface HttpRouteResponse {
  status: number;
  contentType?: string;
  body: string;
}

type HttpRouteHandler = (
  request: HttpRouteRequest
) => Promise<HttpRouteResponse> | HttpRouteResponse;

/**
 * Lightweight HTTP server for module callbacks (such as OAuth redirects).
 * Starts only when `PUBLIC_URL` and a valid `HTTP_PORT` are configured.
 */
class HttpService implements Service {
  private readonly routes = new Map<string, HttpRouteHandler>();
  private server: Server | null = null;

  /** Builds a full public callback URL for a registered path, or `null` if unconfigured. */
  callbackUrl(pathname: string): string | null {
    const base = publicUrl();
    if (!base || httpPort() === undefined) return null;
    const basePath = base.pathname.replace(/\/$/, "");
    const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
    return `${base.origin}${basePath}${normalizedPath}`;
  }

  registerRoute(pathname: string, handler: HttpRouteHandler): () => void {
    const normalized = pathname.startsWith("/") ? pathname : `/${pathname}`;
    this.routes.set(normalized, handler);
    return () => {
      if (this.routes.get(normalized) === handler) {
        this.routes.delete(normalized);
      }
    };
  }

  boundPort(): number | null {
    const address = this.server?.address();
    return address && typeof address === "object" ? address.port : null;
  }

  isListening(): boolean {
    return this.boundPort() !== null;
  }

  async start(portOverride?: number): Promise<void> {
    if (this.server) return;
    const base = publicUrl();
    const port = portOverride ?? httpPort();
    if (!base || port === undefined) return;

    const server = createServer((req, res) => {
      void this.handle(req, res);
    });
    server.headersTimeout = 10_000;
    server.requestTimeout = 30_000;
    server.keepAliveTimeout = 5_000;

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, () => {
        server.off("error", reject);
        resolve();
      });
    });

    server.on("error", (err) => {
      logger.error({ err }, "HTTP server error");
    });

    this.server = server;
    logger.info(
      `HTTP server listening on port ${this.boundPort() ?? port} (${base.origin})`
    );
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      const forceClose = setTimeout(() => {
        server.closeAllConnections();
      }, 3_000);
      forceClose.unref();
      server.close(() => {
        clearTimeout(forceClose);
        resolve();
      });
      server.closeIdleConnections();
    });
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    if (req.method !== "GET") {
      res.writeHead(405, {
        Allow: "GET",
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end("Method Not Allowed");
      return;
    }

    const rawUrl = req.url ?? "/";
    if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }

    let url: URL;
    try {
      url = new URL(rawUrl, "http://localhost");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }
    const handler = this.routes.get(url.pathname);
    if (!handler) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    try {
      const response = await handler({ url, raw: req });
      res.writeHead(response.status, {
        "Content-Type": response.contentType ?? "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      });
      res.end(response.body);
    } catch (err) {
      logger.error(
        { err },
        `HTTP route handler failed | path = ${url.pathname}`
      );
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      }
      if (!res.writableEnded) {
        res.end("Internal Server Error");
      }
    }
  }
}

export default declareService(new HttpService());
