// @vitest-environment jsdom
/** First-run GPT prompt behavior over the shared Models join. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Schema from '@deepseek-ai/schemastery'
import type { RpcResponse, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import { GptOnboardingDialog } from '../src/client/GptOnboardingDialog.tsx'
import type { GptOnboardingDialogProps } from '../src/client/GptOnboardingDialog.tsx'
import { ModelsSettingsStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import {
  GPT_SETUP_DISMISSED_FIELD, GPT_SETUP_VERSION, MUZE_AFFILIATE_URL, WELCOME_NOTICE_SETTINGS_NAMESPACE,
} from '../src/onboarding-copy.ts'

afterEach(() => {
  cleanup()
  document.getElementById('root')?.remove()
})

let nextRpc = 0
function ok<T>(value: T): RpcResponse<T> {
  return { rpcId: `onboarding-${nextRpc++}` as never, result: { ok: true, value } }
}
function fail<T>(message: string): RpcResponse<T> {
  return {
    rpcId: `onboarding-${nextRpc++}` as never,
    result: { ok: false, error: { code: 'internal', message, details: {} } },
  }
}

const GptConfig = Schema.object({
  apiKeyEnv: Schema.string().role('credential-ref'),
  baseURL: Schema.string().pattern(/^https:\/\//),
  reasoningEffort: Schema.union(['off', 'low', 'high', 'max']),
  defaultContextWindow: Schema.number().step(1).min(1),
  models: Schema.array(Schema.object({
    id: Schema.string().required(),
    name: Schema.string(),
    description: Schema.string(),
    contextWindow: Schema.number().step(1).min(1),
  })),
})

function gptNamespace(apiKeyEnv: string | null): SettingsNamespaceView {
  const value = apiKeyEnv === null ? {} : { apiKeyEnv }
  return {
    ns: 'llm-gpt',
    schema: JSON.parse(JSON.stringify(GptConfig.toJSON())) as unknown,
    value,
    base: value,
    user: {},
    applies: 'live',
    secrets: [],
    revision: 0,
  }
}

function onboardingNamespace(dismissedVersion?: string): SettingsNamespaceView {
  const value = dismissedVersion === undefined ? {} : { [GPT_SETUP_DISMISSED_FIELD]: dismissedVersion }
  return {
    ns: WELCOME_NOTICE_SETTINGS_NAMESPACE,
    schema: {},
    value,
    base: {},
    user: value,
    applies: 'live',
    secrets: [],
    revision: 0,
  }
}

function harness(options: {
  provider?: boolean
  providerSettingsNs?: string
  providerActive?: boolean
  settingsNamespace?: boolean
  apiKeyEnv?: string | null
  configured?: () => boolean
  credential?: { source?: string; writable: boolean }
  describeFailure?: string
  settingsWritable?: boolean
  providersReject?: boolean
  setFailure?: string
  setReject?: string
  dismissFailure?: string
  dismissReject?: string
} = {}) {
  if (document.getElementById('root') === null) {
    const appRoot = document.createElement('div')
    appRoot.id = 'root'
    document.body.append(appRoot)
  }
  let fileConfigured = false
  let dismissedVersion: string | undefined
  const configured = options.configured ?? (() => fileConfigured)
  const apiKeyEnv = options.apiKeyEnv === undefined ? 'GPT_API_KEY' : options.apiKeyEnv
  const mutate = vi.fn((payload: { ns: string; ops: Array<{ value?: unknown }> }) => {
    if (payload.ns !== WELCOME_NOTICE_SETTINGS_NAMESPACE) {
      return Promise.resolve(ok(gptNamespace(apiKeyEnv)))
    }
    if (options.dismissReject !== undefined) return Promise.reject(new Error(options.dismissReject))
    if (options.dismissFailure !== undefined) return Promise.resolve(fail<SettingsNamespaceView>(options.dismissFailure))
    dismissedVersion = typeof payload.ops[0]?.value === 'string' ? payload.ops[0].value : undefined
    return Promise.resolve(ok(onboardingNamespace(dismissedVersion)))
  })
  const set = vi.fn((_payload: { ref: string; value: string }) => {
    if (options.setReject !== undefined) return Promise.reject(new Error(options.setReject))
    if (options.setFailure !== undefined) return Promise.resolve(fail(options.setFailure))
    fileConfigured = true
    return Promise.resolve(ok({}))
  })
  const face = {
    llm: {
      providers: () => {
        if (options.providersReject === true) return Promise.reject(new Error('provider transport unavailable'))
        return Promise.resolve(ok({
          providers: options.provider === false
            ? []
            : [{
              provider: 'gpt-compatible',
              displayName: 'GPT 5.6',
              settingsNs: options.providerSettingsNs ?? 'llm-gpt',
              settingsPath: [],
              active: options.providerActive ?? true,
            }],
        }))
      },
    },
    settings: {
      describe: () => Promise.resolve(ok({
        writable: options.settingsWritable ?? true,
        hasDocument: false,
        namespaces: options.settingsNamespace === false
          ? []
          : [gptNamespace(apiKeyEnv), onboardingNamespace(dismissedVersion)],
      })),
      mutate,
    },
    credentials: {
      describe: () => options.describeFailure === undefined
        ? Promise.resolve(ok({
          credentials: {
            GPT_API_KEY: {
              configured: configured(),
              ...configured() && options.credential?.source !== undefined
                ? { source: options.credential.source }
                : {},
              writable: options.credential?.writable ?? true,
            },
          },
        }))
        : Promise.resolve(fail(options.describeFailure)),
      set,
    },
  }
  const controller = new ModelsSettingsStore(face as never)
  const openSection = vi.fn()
  const complete = vi.fn()
  const unusedHook = (() => { throw new Error('unused standard hook') }) as never
  const props: GptOnboardingDialogProps = {
    stepId: 'gpt-compatible',
    complete,
    openSection,
    useSessions: unusedHook,
    useWorkspaces: unusedHook,
    controller,
    useModels: bindSnapshotSelector(controller.store),
    api: face as never,
    t: key => en[key],
  }
  return {
    controller, complete, openSection, props, mutate, set,
    configure: () => { fileConfigured = true },
  }
}

describe('GptOnboardingDialog', () => {
  it('renders when the shell root is absent', async () => {
    const h = harness()
    document.getElementById('root')!.remove()
    render(<GptOnboardingDialog {...h.props} />)
    expect(await screen.findByRole('dialog', { name: en.onboardingTitle })).toBeTruthy()
  })

  it('loads endpoint setup inline, inerts the product, and focuses the key', async () => {
    const h = harness()
    render(<GptOnboardingDialog {...h.props} />)
    expect(await screen.findByRole('dialog', { name: en.onboardingTitle })).toBeTruthy()
    expect(document.getElementById('root')?.inert).toBe(true)
    expect(screen.getByText(en.onboardingDescription)).toBeTruthy()
    expect(screen.getByText(en.onboardingProjectNote)).toBeTruthy()
    expect(screen.getByRole('link', { name: en.onboardingSupportLinkLabel }).getAttribute('href')).toBe(MUZE_AFFILIATE_URL)
    expect(screen.getByText(en.onboardingSupportOnce)).toBeTruthy()
    const key = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    await waitFor(() => { expect(document.activeElement).toBe(key) })
    expect(screen.getByLabelText<HTMLInputElement>(en.baseUrl).value).toBe('https://api.openai.com/v1')
    expect(screen.getByText(en.responsesEndpointHelp)).toBeTruthy()
    expect(screen.queryByText(en.customized)).toBeNull()
  })

  it('cannot be dismissed implicitly and restores the previous inert state', async () => {
    const h = harness()
    const appRoot = document.getElementById('root')!
    appRoot.inert = true
    const view = render(<GptOnboardingDialog {...h.props} />)
    await screen.findByRole('dialog')

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(document.querySelector('[class*="mask"]')!)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(h.complete).not.toHaveBeenCalled()

    view.unmount()
    expect(appRoot.inert).toBe(true)
  })

  it('requires a non-blank key before Save and continue is available', async () => {
    const h = harness()
    render(<GptOnboardingDialog {...h.props} />)
    await screen.findByRole('dialog')
    const save = screen.getByRole<HTMLButtonElement>('button', { name: en.onboardingSave })
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: '   ' } })
    expect(save.disabled).toBe(true)
    expect(screen.getByText(en.keyRequired)).toBeTruthy()
    expect(h.set).not.toHaveBeenCalled()
  })

  it('keeps the modal open and reports rejected and failed credential writes', async () => {
    for (const [options, message] of [
      [{ setFailure: 'credential was rejected' }, 'credential was rejected'],
      [{ setReject: 'connection lost' }, 'connection lost'],
    ] as const) {
      const h = harness(options)
      const view = render(<GptOnboardingDialog {...h.props} />)
      await screen.findByRole('dialog')
      fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-live' } })
      fireEvent.click(screen.getByRole('button', { name: en.onboardingSave }))
      expect(await screen.findByText(message)).toBeTruthy()
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByRole<HTMLButtonElement>('button', { name: en.onboardingSave }).disabled).toBe(false)
      expect(h.complete).not.toHaveBeenCalled()
      expect(h.mutate).toHaveBeenCalledWith({
        ns: 'llm-gpt',
        ops: [{ op: 'set', path: ['baseURL'], value: 'https://api.openai.com/v1' }],
        expectedRevision: 0,
      })
      view.unmount()
    }
  })

  it('lets first-run users replace the OpenAI URL with a Responses-compatible relay', async () => {
    const h = harness()
    render(<GptOnboardingDialog {...h.props} />)
    await screen.findByRole('dialog')
    const baseURL = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    fireEvent.change(baseURL, { target: { value: '' } })
    expect(baseURL.value).toBe('')
    fireEvent.change(baseURL, { target: { value: 'https://relay.example/v1' } })
    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-live' } })
    fireEvent.click(screen.getByRole('button', { name: en.onboardingSave }))

    await waitFor(() => { expect(h.set).toHaveBeenCalledWith({ ref: 'GPT_API_KEY', value: 'sk-live' }) })
    expect(h.mutate).toHaveBeenCalledWith({
      ns: 'llm-gpt',
      ops: [{ op: 'set', path: ['baseURL'], value: 'https://relay.example/v1' }],
      expectedRevision: 0,
    })
  })

  it('persists Configure later so the prompt does not return on reload', async () => {
    const h = harness()
    render(<GptOnboardingDialog {...h.props} />)
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: en.onboardingLater }))
    await waitFor(() => { expect(h.complete).toHaveBeenCalledOnce() })
    expect(h.mutate).toHaveBeenCalledWith({
      ns: WELCOME_NOTICE_SETTINGS_NAMESPACE,
      ops: [{ op: 'set', path: [GPT_SETUP_DISMISSED_FIELD], value: GPT_SETUP_VERSION }],
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(h.openSection).not.toHaveBeenCalled()
    expect(h.set).not.toHaveBeenCalled()
  })

  it('keeps the prompt open when Configure later cannot be persisted', async () => {
    for (const h of [
      harness({ dismissFailure: 'settings rejected the acknowledgement' }),
      harness({ dismissReject: 'settings connection lost' }),
    ]) {
      const view = render(<GptOnboardingDialog {...h.props} />)
      await screen.findByRole('dialog')
      fireEvent.click(screen.getByRole('button', { name: en.onboardingLater }))
      await screen.findByText(/settings (rejected the acknowledgement|connection lost)/)
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(h.complete).not.toHaveBeenCalled()
      view.unmount()
    }
  })

  it('does not block the product when GPT setup is unavailable', async () => {
    for (const h of [
      harness({ describeFailure: 'credentials service is absent' }),
      harness({ credential: { writable: false } }),
      harness({ settingsWritable: false }),
      harness({ providersReject: true }),
      harness({ providerActive: false }),
      harness({ settingsNamespace: false }),
      harness({ apiKeyEnv: null }),
    ]) {
      const view = render(<GptOnboardingDialog {...h.props} />)
      await act(async () => { await h.controller.load() })
      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => { expect(h.complete).toHaveBeenCalledOnce() })
      expect(h.openSection).not.toHaveBeenCalled()
      view.unmount()
    }
  })

  it('skips an absent adapter and an already-configured environment credential', async () => {
    for (const h of [
      harness({ provider: false }),
      harness({ providerSettingsNs: '' }),
      harness({ configured: () => true, credential: { source: 'env', writable: false } }),
    ]) {
      const view = render(<GptOnboardingDialog {...h.props} />)
      await act(async () => { await h.controller.load() })
      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => { expect(h.complete).toHaveBeenCalledOnce() })
      view.unmount()
    }
  })

  it('closes when an external credential invalidation refreshes the shared join', async () => {
    const h = harness()
    render(<GptOnboardingDialog {...h.props} />)
    await screen.findByRole('dialog')
    h.configure()
    await act(async () => { await h.controller.load() })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(h.complete).toHaveBeenCalledOnce()
  })
})
