# @relintio/nuxt

Runtime application security for Nuxt 3, from [Relintio](https://relintio.com).

```bash
npx nuxi module add @relintio/nuxt
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@relintio/nuxt'],
  relintio: {
    licenseKey: process.env.RELINTIO_LICENSE_KEY,      // UP_LIVE_…  server only
    publishableKey: process.env.RELINTIO_PUBLISHABLE_KEY, // pk_live_…  browser
  },
});
```

Both keys come from **Dashboard → Deployment → Nuxt**. With no config at all
the module reads `RELINTIO_LICENSE_KEY` and `RELINTIO_PUBLISHABLE_KEY` from the
environment.

## Two keys, because Nuxt is two runtimes

This is the part worth reading before you install it.

Nitro runs on your server. It holds the **licence key**, which is the HMAC key
that signs challenge passports and request signatures — anyone holding it can
walk through your WAF.

The Vue app runs in a visitor's browser. It holds a **publishable key**, which
is public by design and can do exactly one thing: ask Relintio for a verdict.

Nuxt's `runtimeConfig` splits the same way: a private half that stays on the
server and a `public` half that is serialised into the HTML of every page. A
module that took one key and fed both halves would publish the licence key in
the page source of every site that installed it.

So this module takes two, puts each on exactly one side, and **fails the build
if they are swapped** — a `publishableKey` beginning `UP_` throws, and so does
a `licenseKey` beginning `pk_`.

## What each half does

**Nitro middleware** runs before your routes on every request, not on a list of
routes someone remembered to add. It syncs your ruleset, scores the request,
and blocks, challenges, slows or allows before your handler runs. It fails open
on every path: an unreachable control plane, a rules fetch that times out and a
geo lookup that does not resolve all let the request through.

**The client plugin** wraps `window.fetch`. When your own API answers `403`
with an `X-Relintio-Challenge` header, the visitor is challenged and the
request is retried once — never in a loop. It is client-only by construction:
wrapping `fetch` during SSR would wrap Nitro's own request plumbing, and one
visitor's challenge would hold another visitor's page.

## Presenting the challenge

The overlay is yours to style. The plugin hands you state and the three-part
check; it does not inject a fixed-position element into your layout.

```vue
<!-- app.vue -->
<script setup lang="ts">
const { $relintio } = useNuxtApp();
const frame = ref<HTMLIFrameElement>();

function onMessage(event: MessageEvent) {
  if ($relintio.isChallengeSuccess(event, frame.value?.contentWindow)) {
    $relintio.resolveChallenge();
  }
}

onMounted(() => window.addEventListener('message', onMessage));
onBeforeUnmount(() => window.removeEventListener('message', onMessage));
</script>

<template>
  <iframe
    v-if="$relintio.state.value.isChallenging"
    ref="frame"
    :src="$relintio.state.value.challengeUrl"
    v-bind="$relintio.frameAttrs"
    class="relintio-challenge"
  />
  <NuxtPage />
</template>
```

All three checks matter. The origin, because any page can post to any window.
The frame, because the right origin in the wrong frame is still the wrong
frame. And an exact string rather than a prefix, because nothing the visitor
controls should decide whether they passed.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `licenseKey` | `RELINTIO_LICENSE_KEY` | `UP_LIVE_…`. Server only. |
| `publishableKey` | `RELINTIO_PUBLISHABLE_KEY` | `pk_live_…`. Reaches the browser. |
| `apiUrl` | `https://api.relintio.com/v1` | Override for staging or self-hosting. |
| `server` | `true` | Register the Nitro middleware. |
| `client` | `true` | Register the browser plugin. |
| `exceptPaths` | `['/_nuxt', '/__nuxt', '/_ipx', '/favicon.ico']` | Paths the middleware skips. |
| `onlyPaths` | `[]` | Protect only these. Empty means everything not excepted. |
| `trustProxy` | `true` | Read `x-forwarded-*`. See below. |
| `verifyOnMount` | `false` | Ask for a verdict on load. |

Set `server: false` if the licence key is not available at build time and you
only want the browser half; the module then warns rather than half-installing.

## About `trustProxy`

Nitro sits behind a proxy in every target Nuxt ships for — Vercel, Netlify,
Cloudflare, a node-server behind nginx — and Nitro's own request helpers trust
the forwarding headers. The default matches them rather than holding a stricter
posture than the stack around it.

The asymmetry is what decides it. Trusting a spoofed `x-forwarded-proto: https`
on a plaintext connection puts `Secure` on the passport cookie, the browser
declines to send it back, and the visitor is challenged again — an annoyance.
*Not* trusting a real one drops `Secure` from a passport that authorises
passage through the WAF, and it then travels in clear text. One of those is a
nuisance; the other is the credential.

Set `trustProxy: false` only if Nitro is genuinely internet-facing with no
proxy in front of it.

## The engines

`@relintio/agent` on the server and `@relintio/browser-core` in the browser —
the same code the Node, Express, React, Vue, Svelte, Angular and Expo SDKs run.
This package is the Nuxt shape around them and contains no part of the security
model. The Nitro-to-Express translation is the one piece of real logic here,
and it lives in `src/runtime/express-shim.js` with its own tests.

## Licence

See [LICENSE](LICENSE). Same terms as `@relintio/agent`.
