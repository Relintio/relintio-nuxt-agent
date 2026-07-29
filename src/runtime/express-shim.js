/**
 * Present a Nitro request as the Express request the agent engine expects.
 *
 * Nuxt does not run on Express. Nitro hands a handler an h3 event wrapping the
 * raw Node `IncomingMessage` and `ServerResponse`, and the agent engine reads
 * seven properties Express adds and Node does not — `originalUrl`, `hostname`,
 * `ip`, `secure`, and the `status().type().send()` and `redirect()` response
 * helpers.
 *
 * This file is that translation and nothing else. It is a separate module from
 * the Nuxt module itself because it is the part that can be wrong in a way
 * nobody notices: a `secure` that reads `false` behind a load balancer strips
 * `Secure` from the passport cookie and sends it back over plaintext, and
 * that failure looks exactly like everything working.
 */

/**
 * Adapt a raw Node request in place.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {{ trustProxy?: boolean }} [options]
 */
export function adaptRequest(req, options = {}) {
  // Nitro sits behind a proxy in every deployment target Nuxt ships for —
  // Vercel, Netlify, Cloudflare, a node-server behind nginx — and Nitro's own
  // request helpers trust the forwarding headers, so this defaults to matching
  // them rather than to a stricter posture the rest of the stack does not hold.
  //
  // The asymmetry is what decides it. Trusting a spoofed `x-forwarded-proto:
  // https` on a plaintext connection puts `Secure` on the passport cookie, the
  // browser then declines to send it back, and the visitor is challenged
  // again — an annoyance. Not trusting a real one drops `Secure` from a
  // passport that authorises passage through the WAF, and it then travels in
  // clear text. One of those is a nuisance and the other is the credential.
  const trustProxy = options.trustProxy !== false;

  const headers = req.headers || {};
  const forwardedProto = trustProxy ? firstHeaderValue(headers['x-forwarded-proto']) : '';
  const forwardedHost = trustProxy ? firstHeaderValue(headers['x-forwarded-host']) : '';
  const forwardedFor = trustProxy ? firstHeaderValue(headers['x-forwarded-for']) : '';

  const host = forwardedHost || String(headers.host || '');

  // Express's `originalUrl` is the URL as the visitor sent it, before any
  // router rewrote it. Nitro has not rewritten anything at the point this
  // runs, so `req.url` is that value — but the agent's path matching is
  // written against `originalUrl`, and leaving it undefined would silently
  // match every `onlyPaths` rule against `/`.
  if (typeof req.originalUrl !== 'string') {
    req.originalUrl = req.url || '/';
  }

  req.hostname = stripPort(host) || 'localhost';

  req.secure = forwardedProto
    ? forwardedProto.toLowerCase() === 'https'
    : Boolean(req.socket && req.socket.encrypted);

  // Only consulted on the honeypot path, which runs before the ruleset has
  // been fetched and so cannot use the CDN-aware detection the engine applies
  // everywhere else. Without this, a honeypot hit behind a proxy bans the
  // proxy's own address — which is to say, everyone.
  req.ip = forwardedFor || (req.socket && req.socket.remoteAddress) || '';

  return req;
}

/**
 * Adapt a raw Node response in place.
 *
 * Adds the four Express helpers the engine uses to answer a blocked request.
 * Everything else it needs — `setHeader`, `headersSent`, `writableEnded` — is
 * already on `ServerResponse`.
 *
 * @param {import('node:http').ServerResponse} res
 */
export function adaptResponse(res) {
  if (typeof res.status !== 'function') {
    res.status = function status(code) {
      this.statusCode = code;

      return this;
    };
  }

  if (typeof res.type !== 'function') {
    res.type = function type(contentType) {
      const value = String(contentType);

      this.setHeader(
        'Content-Type',
        value.includes('charset') || !value.startsWith('text/') ? value : `${value}; charset=utf-8`,
      );

      return this;
    };
  }

  if (typeof res.send !== 'function') {
    res.send = function send(body) {
      // A block page written twice is an ERR_HTTP_HEADERS_SENT crash in the
      // customer's server log with our name on it.
      if (this.headersSent || this.writableEnded) {
        return this;
      }

      this.end(body == null ? '' : String(body));

      return this;
    };
  }

  if (typeof res.redirect !== 'function') {
    res.redirect = function redirect(codeOrUrl, maybeUrl) {
      // Express accepts both `redirect(url)` and `redirect(code, url)`. The
      // engine uses the two-argument form; supporting one shape only would
      // work today and break the first time the engine changes.
      const code = typeof codeOrUrl === 'number' ? codeOrUrl : 302;
      const url = typeof codeOrUrl === 'number' ? maybeUrl : codeOrUrl;

      if (this.headersSent || this.writableEnded) {
        return this;
      }

      this.statusCode = code;
      this.setHeader('Location', String(url));
      this.end();

      return this;
    };
  }

  return res;
}

function firstHeaderValue(value) {
  if (Array.isArray(value)) {
    return String(value[0] || '').split(',')[0].trim();
  }

  return String(value || '').split(',')[0].trim();
}

function stripPort(host) {
  const value = String(host || '');

  // An IPv6 literal is bracketed — `[::1]:3000` — so a naive split on the
  // first colon would return `[`.
  if (value.startsWith('[')) {
    const close = value.indexOf(']');

    return close === -1 ? value : value.slice(0, close + 1);
  }

  const colon = value.indexOf(':');

  return colon === -1 ? value : value.slice(0, colon);
}
