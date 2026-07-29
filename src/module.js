import { fileURLToPath } from 'node:url';
import {
  addPlugin,
  addServerHandler,
  createResolver,
  defineNuxtModule,
  useLogger,
} from '@nuxt/kit';

export const MODULE_VERSION = '1.0.0';

/**
 * The Relintio Nuxt module.
 *
 * Nuxt is two runtimes in one project, and the security model is different in
 * each. Nitro runs on your server and holds the **licence key** — the HMAC key
 * that signs challenge passports and request signatures. The Vue app runs in a
 * visitor's browser and may hold only a **publishable key**, which is public
 * by design and can do exactly one thing: ask for a verdict.
 *
 * A single-key Nuxt module would be the worst version of this. `runtimeConfig`
 * splits into a private half and a `public` half that is serialised into the
 * client bundle, and one option feeding both would put the licence key in the
 * page source of every Nuxt site that installed it. So this module takes two
 * keys, puts each on exactly one side, and refuses to start if they are
 * swapped.
 */
export default defineNuxtModule({
  meta: {
    name: '@relintio/nuxt',
    configKey: 'relintio',
    compatibility: {
      nuxt: '>=3.0.0',
    },
  },

  defaults: {
    /** `UP_LIVE_…`. Server side only. Never reaches the browser. */
    licenseKey: process.env.RELINTIO_LICENSE_KEY || '',

    /** `pk_live_…`. Serialised into the client bundle, which is the point. */
    publishableKey: process.env.RELINTIO_PUBLISHABLE_KEY || '',

    apiUrl: process.env.RELINTIO_API_URL || 'https://api.relintio.com/v1',

    /** Protect the server routes. */
    server: true,

    /** Handle challenges in the browser. */
    client: true,

    /** Paths the Nitro middleware skips. */
    exceptPaths: ['/_nuxt', '/__nuxt', '/_ipx', '/favicon.ico'],

    /** Paths to protect exclusively. Empty means everything not excepted. */
    onlyPaths: [],

    /** See `express-shim.js`. Nitro trusts its forwarding headers; so do we. */
    trustProxy: true,

    /** Ask for a verdict on load. Only for a Nuxt app with no server of yours. */
    verifyOnMount: false,
  },

  setup(options, nuxt) {
    const logger = useLogger('relintio');
    const resolver = createResolver(import.meta.url);

    // The mistake this module exists to make impossible. `publicRuntimeConfig`
    // is serialised into the HTML of every page; a licence key placed there is
    // published, and anyone reading the page source can mint themselves a
    // passport through the WAF. It is worth refusing the build over.
    if (options.publishableKey && options.publishableKey.startsWith('UP_')) {
      throw new Error(
        '[Relintio] `publishableKey` is a licence key. It would be serialised into the client bundle and served to every visitor. Get a publishable key (pk_live_…) from Dashboard → Deployment → Nuxt.',
      );
    }

    if (options.licenseKey && options.licenseKey.startsWith('pk_')) {
      throw new Error(
        '[Relintio] `licenseKey` is a publishable key. A publishable key cannot sign passports, so the server agent would reject every request it signed. Use the UP_LIVE_… key from Dashboard → Deployment → Nuxt.',
      );
    }

    if (options.server && !options.licenseKey) {
      logger.warn(
        'No licenseKey — the Nitro middleware will not be registered and your server routes are unprotected. Set RELINTIO_LICENSE_KEY, or set `relintio.server: false` to silence this.',
      );
    }

    if (options.client && !options.publishableKey) {
      logger.warn(
        'No publishableKey — challenges will not be presented in the browser. Set RELINTIO_PUBLISHABLE_KEY, or set `relintio.client: false` to silence this.',
      );
    }

    nuxt.options.runtimeConfig.relintio = {
      ...(nuxt.options.runtimeConfig.relintio || {}),
      licenseKey: options.licenseKey,
      apiUrl: options.apiUrl,
      exceptPaths: options.exceptPaths,
      onlyPaths: options.onlyPaths,
      trustProxy: options.trustProxy,
      enabled: Boolean(options.server && options.licenseKey),
    };

    nuxt.options.runtimeConfig.public.relintio = {
      ...(nuxt.options.runtimeConfig.public.relintio || {}),
      publishableKey: options.publishableKey,
      apiUrl: options.apiUrl,
      verifyOnMount: options.verifyOnMount,
      enabled: Boolean(options.client && options.publishableKey),
    };

    nuxt.options.alias['#relintio'] = fileURLToPath(new URL('./runtime', import.meta.url));

    if (options.server && options.licenseKey) {
      addServerHandler({
        // No `route`, so it runs as middleware on every request rather than
        // as a handler for one. Enforcement that only covers the routes
        // someone remembered to list is enforcement with a list of holes.
        handler: resolver.resolve('./runtime/server/middleware'),
        middleware: true,
      });
    }

    if (options.client && options.publishableKey) {
      addPlugin({
        src: resolver.resolve('./runtime/plugin.client'),
        mode: 'client',
      });
    }
  },
});
