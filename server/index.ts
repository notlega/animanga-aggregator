import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { RPCHandler } from "@orpc/server/fetch";
import { getContext } from "@server/context";
import { appRouter } from "@server/routers";
import { Hono } from "hono";

const handler = new RPCHandler(appRouter);

const app = new Hono();

app.use("/rpc/*", async (c, next) => {
  const { matched, response } = await handler.handle(c.req.raw, {
    prefix: "/rpc",
    context: await getContext(),
  });

  if (matched) {
    return c.newResponse(response.body, response);
  }

  await next();
});

// prod: hono serves the built spa, dev: vite owns the frontend
app.use("*", serveStatic({ root: "./dist/web" }));
app.get("*", serveStatic({ path: "./dist/web/index.html" }));

const port = Number(process.env.PORT ?? 5174);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.info(`server listening on http://localhost:${info.port}`);
});

server.on("error", (error) => {
  console.error(
    `server failed to start - ${error instanceof Error ? error.message : String(error)}`,
  );

  process.exit(1);
});
