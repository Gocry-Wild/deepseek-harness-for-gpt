# Agent Note: official GPT first-run provider setup

Status: implemented

English | [中文](2026-07-30-deepseek-onboarding-credential-setup.zh.md)

## Problem

The [web configuration plane](../architecture/2026-07-30-web-config-plane.md) makes provider settings and credentials live-editable, but a first-time user still lands on the empty conversation Hero without an actionable explanation when the shipped `gpt-compatible` route has no credential. The Models page can repair that state, yet requiring the user to discover it weakens onboarding. A key alone is also insufficient for a relay user unless the endpoint can be entered in the same flow. The prompt must not confuse a missing credential with a missing adapter: the browser can edit an existing `llm-gpt` profile, but it cannot dynamically mount the plugin.

## Decision

**One readiness projection owns both Models and onboarding facts.** `ui-settings-models` keeps a single store that joins `llm.providers({})`, redacted `settings.describe({})`, and batched `credentials.describe({refs})`. The onboarding projection selects the `gpt-compatible` configurable-provider entry owned by the `llm-gpt` namespace and empty settings path, reads the effective `apiKeyEnv`, and evaluates the matching credential descriptor. A live route with the same provider id but no matching configurable-provider declaration is adapter-absent for onboarding. A configured process-environment credential is ready and remains read-only.

**The settings shell contributes ordering, not provider policy.** `ui-settings` declares a root-scoped `settings.onboarding` list slot and mounts one ordered step at a time while the current surface is the empty Hero. The active registrant receives `complete()` and a private `openSection(id)` callback; completion transfers ownership to the next entry. `ui-settings-models` registers the GPT step, the preceding welcome notice, and its Models section through `slots.inject()`, so every contribution follows one client Cordis plugin's lifecycle and the dialogs cannot stack. Their common presentation is owned by the [shared-modal onboarding decision](2026-08-13-shared-modal-product-onboarding.md).

**The prompt renders the existing provider editor inline.** A mounted, active adapter with a resolved, writable, unconfigured reference renders `ProviderEditor` in setup-only mode inside the shared onboarding modal. That mode exposes the password input and Base URL without the model catalog. A new profile starts with `https://api.openai.com/v1`; an existing profile shows its saved endpoint, and either value can be cleared or replaced with a relay base URL. Adjacent copy states that Chat Completions and DeepSeek-specific endpoints are unsupported. The component writes endpoint changes through `settings.mutate`, writes the key through `credentials.set({ref, value})`, and keeps the secret outside settings. Configure later writes the exact `ui-onboarding.gptSetupDismissedVersion`, so the same setup version does not return on the next launch. The [model-identity and onboarding-state correction](../bug-fix/2026-08-19-gpt-model-identity-and-onboarding-state.md) owns that durable deferral. An absent adapter remains skipped because the browser cannot mount a missing Cordis plugin.

**Unavailable states do not capture the product.** An absent configurable-provider entry, inactive route, failed initial join, read-only deployment, or unresolved settings or credential capability completes the step without rendering because the onboarding action cannot repair that state. The Models page remains the deployment diagnostic and retry surface. The shared join reads the versioned deferral from the existing `ui-onboarding` namespace alongside provider settings. Settings, credential, provider-topology, and connection invalidations all refresh that join, so an external credential update or successful deferral completes an open step without a reload.

## Alternatives considered

**A separate onboarding store and readiness RPC sequence** — rejected because it would create a second client-side interpretation of provider identity, settings paths, secret sidecars, credential references, and invalidation ordering beside the Models page.

**A standalone provider form inside onboarding** — rejected because it would duplicate the Models editor's endpoint and secret drafts, validation, errors, path-addressed settings mutation, and configured-state convergence. The modal renders the existing `ProviderEditor` in a constrained mode instead.

**Show only the API key and leave the endpoint in Models** — rejected because a custom-relay key cannot produce a usable route while the adapter still targets the public OpenAI endpoint. The first-run flow presents both required connection facts together.

**Writing the API key into provider settings** — rejected because a literal secret would enter the settings mutation path and whole-section replacement cannot safely reconstruct redacted values. Credential storage is already the product seam and supplies immediate invalidation.

**Showing the prompt when `llm-gpt` is absent** — rejected because browser navigation has no supported operation that mounts the missing Cordis plugin.

## Consequences

The ordered flow leads from the product notice to an inline GPT connection form without restarting: a keyless browser test boots the real Web composition under an isolated harness home, verifies the default public endpoint, persists Configure later across a reload, restores the prompt by clearing that versioned fact, stores the endpoint in `settings.yaml`, stores a generated key in `.credentials.yaml`, verifies no key reaches DOM, ARIA, or browser console output, and confirms the ordinary Models page reports configured. React tests pin endpoint replacement, durable deferral and its failure path, managed-file and process-environment credentials, missing providers and capabilities, external invalidation, and coordinator transfer. The flow preserves the configuration plane's path-addressed settings writes and separate credential storage rather than adding local secret handling or whole-section replacement.
