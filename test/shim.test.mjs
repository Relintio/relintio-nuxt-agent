/**
 * The translation between Nitro and the agent engine.
 *
 * These are the properties whose absence or wrongness is invisible: a missing
 * `originalUrl` matches every path rule against `/`, a `secure` that reads
 * false behind a load balancer strips `Secure` from the passport cookie, and a
 * `req.ip` taken from the socket bans the proxy rather than the visitor.
 * Nothing about a deployment with any of these wrong looks broken.
 *
 * Run: node --test test/shim.test.mjs
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { adaptRequest, adaptResponse } = await import('../src/runtime/express-shim.js');

function rawRequest(overrides = {}) {
  return {
    method: 'GET',
    url: '/checkout?step=2',
    headers: { host: 'shop.example.com:3000' },
    socket: { remoteAddress: '10.0.0.4', encrypted: false },
    ...overrides,
  };
}

function rawResponse() {
  const written = { headers: {}, body: null, ended: false };

  return {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) {
      written.headers[name.toLowerCase()] = value;
    },
    end(body) {
      written.body = body;
      written.ended = true;
      this.headersSent = true;
      this.writableEnded = true;
    },
    written,
  };
}

describe('the request', () => {
  it('gives the engine the URL the visitor sent', () => {
    // Without this the engine's path matching runs against `undefined`, every
    // onlyPaths rule fails to match, and the deployment silently protects
    // nothing.
    const req = adaptRequest(rawRequest());

    assert.equal(req.originalUrl, '/checkout?step=2');
  });

  it('does not overwrite an originalUrl something upstream already set', () => {
    const req = adaptRequest(rawRequest({ originalUrl: '/api/checkout', url: '/checkout' }));

    assert.equal(req.originalUrl, '/api/checkout');
  });

  it('reads the host without its port', () => {
    assert.equal(adaptRequest(rawRequest()).hostname, 'shop.example.com');
  });

  it('keeps an IPv6 literal intact', () => {
    // `[::1]:3000` split on the first colon gives `[`, which then reaches the
    // platform as the protected domain.
    const req = adaptRequest(rawRequest({ headers: { host: '[::1]:3000' } }));

    assert.equal(req.hostname, '[::1]');
  });

  describe('and whether it is secure', () => {
    it('believes the forwarding header, because Nitro does', () => {
      const req = adaptRequest(rawRequest({
        headers: { host: 'shop.example.com', 'x-forwarded-proto': 'https' },
      }));

      assert.equal(req.secure, true);
    });

    it('takes the first hop when a chain of proxies has appended to it', () => {
      const req = adaptRequest(rawRequest({
        headers: { host: 'shop.example.com', 'x-forwarded-proto': 'https, http' },
      }));

      assert.equal(req.secure, true);
    });

    it('falls back to the socket when there is no proxy in front', () => {
      const direct = adaptRequest(rawRequest({
        socket: { remoteAddress: '203.0.113.7', encrypted: true },
      }));

      assert.equal(direct.secure, true);
    });

    it('ignores the forwarding headers entirely when told not to trust them', () => {
      const req = adaptRequest(
        rawRequest({
          headers: {
            host: 'shop.example.com',
            'x-forwarded-proto': 'https',
            'x-forwarded-host': 'evil.example.com',
            'x-forwarded-for': '198.51.100.9',
          },
        }),
        { trustProxy: false },
      );

      assert.equal(req.secure, false);
      assert.equal(req.hostname, 'shop.example.com');
      assert.equal(req.ip, '10.0.0.4');
    });
  });

  it('reports the visitor rather than the proxy', () => {
    // req.ip is read on the honeypot path, which runs before the ruleset is
    // available and so cannot use the engine's CDN-aware detection. Taking it
    // from the socket bans the proxy, which is every visitor behind it.
    const req = adaptRequest(rawRequest({
      headers: { host: 'shop.example.com', 'x-forwarded-for': '198.51.100.9, 10.0.0.4' },
    }));

    assert.equal(req.ip, '198.51.100.9');
  });
});

describe('the response', () => {
  it('answers a block the way the engine writes one', () => {
    const res = adaptResponse(rawResponse());

    res.status(403).type('text/html').send('<html>blocked</html>');

    assert.equal(res.statusCode, 403);
    assert.equal(res.written.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(res.written.body, '<html>blocked</html>');
  });

  it('does not add a charset to a type that already carries one', () => {
    const res = adaptResponse(rawResponse());

    res.type('application/json');
    assert.equal(res.written.headers['content-type'], 'application/json');

    const other = adaptResponse(rawResponse());
    other.type('text/html; charset=iso-8859-1');
    assert.equal(other.written.headers['content-type'], 'text/html; charset=iso-8859-1');
  });

  it('redirects the way the engine calls it', () => {
    const res = adaptResponse(rawResponse());

    res.redirect(302, '/checkout');

    assert.equal(res.statusCode, 302);
    assert.equal(res.written.headers.location, '/checkout');
    assert.equal(res.written.ended, true);
  });

  it('accepts the single-argument redirect Express also allows', () => {
    const res = adaptResponse(rawResponse());

    res.redirect('/checkout');

    assert.equal(res.statusCode, 302);
    assert.equal(res.written.headers.location, '/checkout');
  });

  it('refuses to write a response that has already finished', () => {
    // The engine blocks, writes its page, and then a later branch writes
    // again. In Express that is ERR_HTTP_HEADERS_SENT in the customer's log
    // with our name on it.
    const res = adaptResponse(rawResponse());

    res.status(403).send('first');
    res.status(200).send('second');
    res.redirect(302, '/elsewhere');

    assert.equal(res.written.body, 'first');
    assert.equal(res.written.headers.location, undefined);
  });

  it('leaves helpers Nitro already provides alone', () => {
    // Nitro or another layer may have adapted this response first. Replacing
    // their implementation with ours would change behaviour the rest of their
    // stack depends on.
    const existing = rawResponse();
    const sentinel = () => 'theirs';
    existing.status = sentinel;

    assert.equal(adaptResponse(existing).status, sentinel);
  });
});
