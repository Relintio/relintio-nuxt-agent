import { UltimateProtectorNodeAgent } from '@relintio/agent';
import { defineEventHandler, useRuntimeConfig } from '#imports';
import { adaptRequest, adaptResponse } from '../express-shim.js';
import { runGuard } from '../run-guard.js';

/**
 * The Nitro middleware.
 *
 * One agent per process, not one per request. The agent holds the ruleset, the
 * reverse-DNS cache, the blocked-IP set and the per-IP token buckets; building
 * a new one for each request would refetch the ruleset on every page view and
 * hand every visitor an empty rate-limit bucket, which is to say no rate limit
 * at all.
 */
let agent = null;

function agentFor(config) {
  if (!agent) {
    agent = new UltimateProtectorNodeAgent({
      licenseKey: config.licenseKey,
      apiUrl: config.apiUrl,
      onlyPaths: config.onlyPaths && config.onlyPaths.length ? config.onlyPaths : undefined,
      exceptPaths: config.exceptPaths && config.exceptPaths.length ? config.exceptPaths : undefined,
      agentKind: 'nuxt',
    });
  }

  return agent;
}

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event).relintio;

  if (!config || !config.enabled) {
    return;
  }

  const req = adaptRequest(event.node.req, { trustProxy: config.trustProxy });
  const res = adaptResponse(event.node.res);

  await runGuard(agentFor(config), req, res);

  // Returning nothing lets Nitro carry on to the route. When the agent
  // answered instead — a block page, a challenge redirect — it ended the
  // response, and h3 reads `event.handled` from the underlying
  // `writableEnded`/`headersSent`, so it stops the stack there rather than
  // writing the page over the top of our block.
});
