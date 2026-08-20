/** Page-store join: GPT directory × namespaces × credentials. */
import { describe, expect, it } from 'vitest'
import type { RpcResponse } from '@deepseek-ai/dsh-api-remotes/client'
import { messageOf, ModelsSettingsStore } from '../src/client/store.ts'

let nextRpc = 0
function ok<T>(value: T): RpcResponse<T> {
  return { rpcId: `r-${nextRpc++}` as never, result: { ok: true, value } }
}
function fail<T>(message: string): RpcResponse<T> {
  return { rpcId: `r-${nextRpc++}` as never, result: { ok: false, error: { code: 'internal', message, details: {} } } }
}

const DIRECTORY = [
  { provider: 'gpt-compatible', displayName: 'GPT 5.6', settingsNs: 'llm-gpt', settingsPath: [], active: true },
  { provider: 'relay', displayName: 'Relay', settingsNs: 'llm-custom', settingsPath: ['profiles', 'relay'], active: true },
  { provider: 'ghost', displayName: 'Ghost', settingsNs: '', settingsPath: [], active: true },
]

const NAMESPACES = [
  {
    ns: 'llm-gpt', schema: {}, value: { apiKeyEnv: 'GPT_API_KEY', baseURL: 'https://base' },
    base: { baseURL: 'https://base' }, applies: 'live' as const, secrets: [], revision: 0,
  },
  {
    ns: 'llm-custom', schema: {}, value: { profiles: { relay: { apiKeyEnv: 'RELAY_API_KEY' } } },
    user: { profiles: { relay: { apiKeyEnv: 'RELAY_API_KEY' } } }, applies: 'live' as const, secrets: [], revision: 0,
  },
]

function api(overrides: {
  providers?: () => Promise<RpcResponse<{ providers: typeof DIRECTORY }>>
  describeSettings?: () => Promise<RpcResponse<{ writable: boolean; namespaces: typeof NAMESPACES }>>
  describeCredentials?: (refs: string[]) => Promise<RpcResponse<{ credentials: Record<string, unknown> }>>
} = {}) {
  const seenRefs: string[][] = []
  const face = {
    llm: {
      providers: overrides.providers ?? (() => Promise.resolve(ok({ providers: DIRECTORY }))),
    },
    settings: {
      describe: overrides.describeSettings ?? (() => Promise.resolve(ok({ writable: true, hasDocument: false, namespaces: NAMESPACES }))),
    },
    credentials: {
      describe: (payload: { refs: string[] }) => {
        seenRefs.push(payload.refs)
        return (overrides.describeCredentials ?? (refs => Promise.resolve(ok({
          credentials: Object.fromEntries(refs.map(ref => [ref, { configured: ref === 'RELAY_API_KEY', writable: true }])),
        }))))(payload.refs)
      },
    },
  }
  return { face: face as never, seenRefs }
}

describe('ModelsSettingsStore', () => {
  it('joins the GPT route with configuration and credential state', async () => {
    const { face, seenRefs } = api()
    const store = new ModelsSettingsStore(face)
    await store.load()
    const state = store.store.getSnapshot()
    expect(state.status).toBe('ready')
    expect(seenRefs).toEqual([['GPT_API_KEY', 'RELAY_API_KEY']])
    expect(state.rows[0]).toMatchObject({ configured: true, removable: false, credential: { configured: false } })
    expect(state.rows[1]).toMatchObject({ configured: true, removable: true, credential: { configured: true } })
    expect(state.rows[2]).toMatchObject({ configured: false, removable: false })
  })

  it('keeps provider rows usable when credential enrichment fails', async () => {
    const { face } = api({ describeCredentials: () => Promise.resolve(fail('credentials down')) })
    const store = new ModelsSettingsStore(face)
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'ready', credentialError: 'credentials down' })
  })

  it('reports a directory failure and a transport rejection', async () => {
    const broken = api({ providers: () => Promise.resolve(fail('directory down')) })
    const store = new ModelsSettingsStore(broken.face)
    await store.load()
    expect(store.store.getSnapshot()).toMatchObject({ status: 'error', error: 'directory down' })
    const rejected = api({ providers: () => Promise.reject(new Error('transport down')) })
    const rejectedStore = new ModelsSettingsStore(rejected.face)
    await rejectedStore.load()
    expect(rejectedStore.store.getSnapshot()).toMatchObject({ status: 'error', error: 'transport down' })
  })

  it('lets the newest load win', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let call = 0
    const { face } = api({ providers: async () => {
      call += 1
      if (call === 1) { await gate; return fail('stale') }
      return ok({ providers: DIRECTORY })
    } })
    const store = new ModelsSettingsStore(face)
    const first = store.load()
    const second = store.load()
    await second
    release()
    await first
    expect(store.store.getSnapshot().status).toBe('ready')
  })
})

describe('messageOf', () => {
  it('preserves Error messages and stringifies other rejection values', () => {
    expect(messageOf(new Error('connection lost'))).toBe('connection lost')
    expect(messageOf('host refused')).toBe('host refused')
    expect(messageOf(undefined)).toBe('undefined')
  })
})
