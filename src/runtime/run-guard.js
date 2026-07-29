/**
 * Run the agent over one request and wait for it to be done with it.
 *
 * Separated from the Nitro handler because the handler imports `#imports`,
 * which only resolves inside a Nuxt build — and this is the part that can
 * deadlock. A blocked request never calls `next`: the agent writes its block
 * page and returns. Waiting on `next` alone leaves the handler pending until
 * Nitro's request timeout, which reads to the customer as Relintio hanging
 * their site rather than protecting it.
 *
 * So `next` sets a flag and the agent's own promise settling is what releases
 * the wait. Failures release too, on the same fail-open reasoning as every
 * other boundary in this codebase: a fault of ours must not become an outage
 * of theirs.
 *
 * @returns {Promise<boolean>} whether Nitro should carry on to the route.
 */
export async function runGuard(agent, req, res) {
  return new Promise((resolve) => {
    let proceed = false;
    let settled = false;

    const done = () => {
      if (settled) {
        return;
      }

      settled = true;

      // Even if `next` was called, a finished response means the agent
      // answered and there is nothing left to run.
      resolve(proceed && !res.headersSent && !res.writableEnded);
    };

    try {
      agent.handleExpress(req, res, () => { proceed = true; }).then(done, () => {
        proceed = true;
        done();
      });
    } catch {
      proceed = true;
      done();
    }
  });
}
