/**
 * Whether the Nitro handler ever finishes.
 *
 * A blocked request never calls `next`. The agent writes its block page and
 * returns, so a handler that waits on `next` alone stays pending until Nitro's
 * request timeout — the site appears to hang, and the cause looks like
 * Relintio being slow rather than Relintio never releasing.
 *
 * Run: node --test test/run-guard.test.mjs
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { runGuard } = await import('../src/runtime/run-guard.js');

const req = () => ({ method: 'GET', originalUrl: '/checkout', headers: {} });
const res = () => ({ headersSent: false, writableEnded: false });

/** Resolve within the deadline, or report that it hung. */
function within(promise, ms = 300) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve('hung'), ms)),
  ]);
}

describe('running the agent over one request', () => {
  it('carries on to the route when the agent allows the request', async () => {
    const agent = { handleExpress: async (_q, _s, next) => next() };

    assert.equal(await within(runGuard(agent, req(), res())), true);
  });

  it('finishes rather than hanging when the agent answers without calling next', async () => {
    const response = res();
    const agent = {
      handleExpress: async (_q, s) => {
        s.headersSent = true;
      },
    };

    assert.equal(await within(runGuard(agent, req(), response)), false);
  });

  it('does not carry on when the agent both called next and answered', async () => {
    // Belt and braces: even a `next` that has already run cannot be allowed to
    // put the route's response on top of a block page.
    const response = res();
    const agent = {
      handleExpress: async (_q, s, next) => {
        next();
        s.writableEnded = true;
      },
    };

    assert.equal(await within(runGuard(agent, req(), response)), false);
  });

  it('carries on when the agent throws', async () => {
    // Fail open, the same as every other boundary here.
    const agent = {
      handleExpress: async () => {
        throw new Error('the agent broke');
      },
    };

    assert.equal(await within(runGuard(agent, req(), res())), true);
  });

  it('carries on when the agent throws synchronously', async () => {
    const agent = {
      handleExpress: () => {
        throw new Error('bad URL');
      },
    };

    assert.equal(await within(runGuard(agent, req(), res())), true);
  });

  it('settles once even when the agent calls next and then rejects', async () => {
    const agent = {
      handleExpress: async (_q, _s, next) => {
        next();

        throw new Error('threw after releasing');
      },
    };

    assert.equal(await within(runGuard(agent, req(), res())), true);
  });
});
