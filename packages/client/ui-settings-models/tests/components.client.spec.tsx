// @vitest-environment jsdom
/** GPT Responses settings, credential handling, and model-catalog behavior. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Schema from '@deepseek-ai/schemastery'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-web-react'
import type { RpcResponse, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import { ModelsSection, needsSetup, providerCopy, providerTargetLabel } from '../src/client/ModelsSection.tsx'
import type { ModelsSectionInjected } from '../src/client/ModelsSection.tsx'
import { apiKeyFailure } from '../src/client/apiKey.ts'
import { en } from '../src/client/locales.ts'
import { ModelsSettingsStore } from '../src/client/store.ts'

afterEach(cleanup)

const t: ModelsSectionInjected['t'] = key => en[key]
const model = { id: 'gpt-5.6-luna', name: 'GPT 5.6 Luna', contextWindow: 200_000, maxTokens: 128_000 }
const GptConfig = Schema.object({
  provider: Schema.string().default('gpt-compatible'),
  apiKeyEnv: Schema.string().role('credential-ref').default('GPT_API_KEY'),
  baseURL: Schema.string().pattern(/^https:\/\//),
  displayName: Schema.string().default('GPT 5.6'),
  defaultContextWindow: Schema.number().step(1).min(1).default(200_000),
  maxTokens: Schema.number().step(1).min(1),
  models: Schema.array(Schema.object({
    id: Schema.string().required(),
    name: Schema.string(),
    contextWindow: Schema.number().step(1).min(1),
    maxTokens: Schema.number().step(1).min(1),
  })).default([model]),
})

function namespace(user: Record<string, unknown> = {}, revision = 0): SettingsNamespaceView {
  return {
    ns: 'llm-gpt',
    schema: JSON.parse(JSON.stringify(GptConfig.toJSON())) as unknown,
    value: {
      provider: 'gpt-compatible',
      apiKeyEnv: 'GPT_API_KEY',
      displayName: 'GPT 5.6',
      baseURL: 'https://api.openai.com/v1',
      defaultContextWindow: 200_000,
      maxTokens: 128_000,
      models: [model],
      ...user,
    },
    base: { models: [model], defaultContextWindow: 200_000, maxTokens: 128_000 },
    user,
    applies: 'live',
    secrets: [],
    revision,
  }
}

let nextRpc = 0
function ok<T>(value: T): RpcResponse<T> {
  return { rpcId: `r-${nextRpc++}` as never, result: { ok: true, value } }
}
function fail<T>(message: string, code = 'settings-rejected'): RpcResponse<T> {
  return { rpcId: `r-${nextRpc++}` as never, result: { ok: false, error: { code, message } as never } }
}

function scriptedFace(options: {
  configured?: boolean
  mutate?: ReturnType<typeof vi.fn>
} = {}) {
  const configured = options.configured ?? true
  const current = namespace()
  const mutate = options.mutate ?? vi.fn(() => Promise.resolve(ok(current)))
  const face = {
    llm: {
      providers: vi.fn(() => Promise.resolve(ok({ providers: [
        { provider: 'gpt-compatible', displayName: 'GPT 5.6', settingsNs: 'llm-gpt', settingsPath: [], active: true },
      ] }))),
    },
    settings: {
      describe: vi.fn(() => Promise.resolve(ok({ writable: true, hasDocument: true, namespaces: [current] }))),
      mutate,
    },
    credentials: {
      describe: vi.fn((payload: { refs: string[] }) => Promise.resolve(ok({
        credentials: Object.fromEntries(payload.refs.map(ref => [ref, { configured, writable: true }])),
      }))),
      set: vi.fn(() => Promise.resolve(ok({}))),
      unset: vi.fn(() => Promise.resolve(ok({}))),
    },
  }
  return { face, mutate }
}

async function mount(options: Parameters<typeof scriptedFace>[0] = {}) {
  const { face, mutate } = scriptedFace(options)
  const controller = new ModelsSettingsStore(face as never)
  await controller.load()
  render(<ModelsSection
    controller={controller}
    useSnapshot={bindSnapshotSelector(controller.store)}
    api={face as never}
    t={t}
  />)
  return { face, mutate, controller }
}

describe('GPT Responses model settings', () => {
  it('renders the GPT route and edits only the customized endpoint', async () => {
    const { face, mutate } = await mount()
    expect(screen.getByText('GPT 5.6')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.editProvider.replace('{provider}', 'GPT 5.6 (gpt-compatible)') }))
    fireEvent.click(screen.getByText(en.customized))
    const baseURL = screen.getByLabelText<HTMLInputElement>(en.baseUrl)
    expect(baseURL.placeholder).toBe('https://api.openai.com/v1')
    fireEvent.change(baseURL, { target: { value: 'https://relay.example/v1' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(mutate).toHaveBeenCalledOnce() })
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      ns: 'llm-gpt',
      ops: [{ op: 'set', path: ['baseURL'], value: 'https://relay.example/v1' }],
      expectedRevision: 0,
    })
    expect(face.credentials.set).not.toHaveBeenCalled()
  })

  it('keeps Luna and Sol out of the relay endpoint editor', async () => {
    await mount()
    fireEvent.click(screen.getByRole('button', { name: en.editProvider.replace('{provider}', 'GPT 5.6 (gpt-compatible)') }))
    fireEvent.click(screen.getByText(en.customized))
    expect(screen.getByLabelText<HTMLInputElement>(en.baseUrl).placeholder).toBe('https://api.openai.com/v1')
    expect(screen.queryByRole('button', { name: 'Add model' })).toBeNull()
    expect(screen.queryByDisplayValue('gpt-5.6-luna')).toBeNull()
  })

  it('stores a first-run key through credentials without writing a secret to settings', async () => {
    const { face, mutate } = await mount({ configured: false })
    const key = screen.getByLabelText<HTMLInputElement>(en.keyInput)
    fireEvent.change(key, { target: { value: 'sk-test' } })
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(face.credentials.set).toHaveBeenCalledWith({ ref: 'GPT_API_KEY', value: 'sk-test' }) })
    expect(mutate).not.toHaveBeenCalled()
  })

  it('shows the conflict message and does not store a key after a stale settings write', async () => {
    const mutate = vi.fn(() => Promise.resolve(fail('changed', 'settings-conflict')))
    const { face } = await mount({ mutate })
    fireEvent.click(screen.getByRole('button', { name: en.editProvider.replace('{provider}', 'GPT 5.6 (gpt-compatible)') }))
    fireEvent.click(screen.getByText(en.customized))
    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://mine.example/v1' } })
    fireEvent.click(screen.getByText(en.apply))
    await screen.findByText(en.conflict)
    expect(face.credentials.set).not.toHaveBeenCalled()
  })
})

describe('models settings helpers', () => {
  it('identifies the GPT setup posture and stable provider labels', () => {
    const row = {
      entry: { provider: 'gpt-compatible', displayName: 'GPT 5.6', settingsNs: 'llm-gpt', settingsPath: [], active: true },
      configured: true,
      removable: false,
      apiKeyEnv: 'GPT_API_KEY',
      credential: { configured: false, writable: true },
    }
    expect(needsSetup(row, false)).toBe(true)
    expect(needsSetup(row, true)).toBe(false)
    expect(providerTargetLabel(row.entry)).toBe('GPT 5.6 (gpt-compatible)')
    expect(providerCopy('Edit {provider}', row.entry)).toBe('Edit GPT 5.6 (gpt-compatible)')
  })
})

describe('apiKeyFailure', () => {
  it('allows empty fields and printable API keys', () => {
    expect(apiKeyFailure('')).toBeUndefined()
    expect(apiKeyFailure('sk-test-0123')).toBeUndefined()
  })

  it.each(['   ', '\t', 'sk-😀', 'GPT_API_KEY=sk-test', '"sk-test"'])('rejects %s', (value) => {
    expect(apiKeyFailure(value)).toBe('keyBlank' in { keyBlank: true } && value.trim().length === 0 ? 'keyBlank' : 'keyIllegalCharacters')
  })
})
