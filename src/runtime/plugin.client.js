import { RelintioAgent } from '@relintio/browser-core';
import { defineNuxtPlugin, useRuntimeConfig, useState } from '#imports';

/**
 * The browser half.
 *
 * Client-only by filename. The agent wraps `window.fetch`, and doing that
 * during SSR would wrap Nitro's own request plumbing for every visitor at
 * once — one visitor's challenge would hold another visitor's page.
 *
 * The protocol is `@relintio/browser-core`, the same code the React, Vue,
 * Svelte, Angular and Expo SDKs run: the publishable-key refusal, the
 * http/https check on a challenge URL, the ten-second timeout floor, and
 * failing open on every error path. This file is the Nuxt shape around it and
 * holds no part of the security model.
 */
class NuxtAgent extends RelintioAgent {
  agentKind() {
    return 'nuxt';
  }
}

export default defineNuxtPlugin((nuxtApp) => {
  const config = useRuntimeConfig().public.relintio;

  if (!config || !config.enabled) {
    return;
  }

  const agent = new NuxtAgent({
    publishableKey: config.publishableKey,
    apiUrl: config.apiUrl,
  });

  if (!agent.isUsable()) {
    // `isUsable` has already said why, in an error the developer will see the
    // first time they load the page. Nothing is wired up: no fetch wrapper, no
    // key transmitted.
    return;
  }

  // `useState` rather than a module-level ref: Nuxt state is per-request on
  // the server and per-app in the browser, and a module-level ref shared
  // across a server-rendered app is one visitor's challenge shown to another.
  const state = useState('relintio', () => agent.getState());
  const stop = agent.subscribe((next) => {
    state.value = next;
  });

  const restoreFetch = agent.interceptFetch();

  if (config.verifyOnMount) {
    void agent.verify();
  }

  nuxtApp.hook('app:unmount', () => {
    restoreFetch();
    stop();
    agent.dispose();
  });

  return {
    provide: {
      relintio: {
        state,
        verify: () => agent.verify(),

        /**
         * Attach this to the challenge iframe and call it from a `message`
         * listener. Three checks, all required: the origin, because any page
         * can post to any window; the frame, because the right origin in the
         * wrong frame is still the wrong frame; and an exact string, because
         * nothing the visitor controls should decide whether they passed.
         */
        isChallengeSuccess: (event, frameWindow) => agent.isChallengeSuccess(event, frameWindow),
        resolveChallenge: () => agent.resolveChallenge(),

        frameAttrs: {
          sandbox: 'allow-forms allow-scripts allow-same-origin',
          referrerPolicy: 'no-referrer',
        },
      },
    },
  };
});
