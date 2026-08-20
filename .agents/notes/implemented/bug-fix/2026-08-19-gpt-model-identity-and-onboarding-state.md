# Agent Note: Separate GPT model identity from onboarding state

Status: implemented

English | [中文](2026-08-19-gpt-model-identity-and-onboarding-state.zh.md)

## Problem

The GPT-focused route conflated one model and one reasoning level: its default catalog advertised `gpt-5.6-max`, while the adapter separately advertised `max` as a reasoning effort. The UI therefore presented Max beside Luna as though both were model identities, even though the intended models are Luna and Sol. The first-run provider dialog also treated Configure later as an in-memory coordinator completion, so a user who deferred setup saw the same modal after every launch. A saved relay endpoint made the repeated modal look as though that relay were the project default.

## Decision

**Model and reasoning identities remain independent.** The bundled GPT catalog contains `gpt-5.6-luna` and `gpt-5.6-sol`, with the display names GPT 5.6 Luna and GPT 5.6 Sol. The adapter rejects every other model id before request serialization, and the Models page edits the credential and endpoint without exposing model-catalog mutations. The adapter continues to publish `off`, `low`, `medium`, `high`, `xhigh`, and `max` as reasoning efforts for either selected model. Active configuration, examples, tests, and replay fixtures use no `gpt-5.6-max` model id.

**Deferral is a versioned settings fact.** Configure later writes `ui-onboarding.gptSetupDismissedVersion` through `settings.mutate`. The Models/onboarding join treats an exact match with the current setup version as complete, so it does not render that setup prompt on later launches. A future materially changed setup flow can bump the version and ask once again. A rejected or failed settings write leaves the dialog open and shows the error instead of pretending the deferral persisted.

**Endpoint defaults do not overwrite saved routes.** A fresh profile fills `https://api.openai.com/v1`. An existing profile displays its effective saved `baseURL`, including a user-selected relay, because silently replacing it would change the route being configured. Relay URLs remain user settings and never enter the shipped default or project identity.

## Alternatives considered

**Keep `gpt-5.6-max` as a compatibility alias.** Rejected because this pre-release GPT-focused distribution has no external format promise, and the alias would preserve the exact model-versus-effort ambiguity being corrected.

**Infer the model from the reasoning level.** Rejected because model selection and reasoning budget are independent request dimensions. Coupling them would prevent either model from using Max reasoning and would make the selector lie about the actual wire model id.

**Permit arbitrary relay-specific model ids.** Rejected because provider identity and endpoint routing already carry relay customization. Allowing a third model id would reopen the same ambiguous product surface and move this distribution outside its Luna-and-Sol support scope.

**Keep Configure later process-local.** Rejected because a first-run prompt that returns after every restart does not honor the user's explicit choice. The existing `ui-onboarding` namespace already owns durable onboarding facts.

**Always reset the field to the OpenAI URL when the dialog opens.** Rejected because the endpoint is ordinary user-owned provider configuration. The public OpenAI URL is a new-profile default, not authority over an existing relay choice.

## Consequences

The model picker exposes Luna and Sol, while Max appears only in the separate reasoning-level selector. The settings editor keeps provider credentials and Responses endpoints configurable without manufacturing model identities. Focused adapter and UI tests pin both dimensions and reject unknown model ids. The keyless assembled-Web onboarding test persists Configure later, reloads without the GPT setup modal, clears the versioned fact, and then completes the key and endpoint path. The user's saved relay remains visible when it is the active route, but a fresh profile and all shipped examples use the public OpenAI URL unless explicitly overridden.
