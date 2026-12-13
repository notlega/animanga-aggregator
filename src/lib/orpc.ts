import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { AppRouter } from "@server/routers";

// oRPC resolves the endpoint with a bare new URL(), so the link needs an absolute url
const link = new RPCLink({
  url: `${window.location.origin}/rpc`,
});

export const orpc: RouterClient<AppRouter> = createORPCClient(link);

export const queryUtils = createTanstackQueryUtils(orpc);
