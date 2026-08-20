/**
 * GPT first-run step. Readiness comes from the same
 * provider/settings/credential join as the Models page: any provider the user
 * can already talk to ends the step, and only a user with none is offered the
 * primary GPT route. The step reuses that page's credential editor in
 * the onboarding plugin's shared modal, so the key and Responses endpoint are
 * configured together.
 */

import { useEffect } from 'react'
import type { ReactNode } from 'react'
import type { IApiClient } from '@deepseek-ai/dsh-api-remotes/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ModelsSettingsState, ModelsSettingsStore } from './store.ts'
import { onboardingReadiness } from './store.ts'
import { ProviderEditor } from './ProviderEditor.tsx'
import type { en } from './locales.ts'
import { OnboardingModal } from './OnboardingModal.tsx'
import styles from './GptOnboardingDialog.module.css'
import {
  GPT_SETUP_DISMISSED_FIELD, GPT_SETUP_VERSION, MUZE_AFFILIATE_URL, WELCOME_NOTICE_SETTINGS_NAMESPACE,
} from '../onboarding-copy.ts'

/** Registration-side dependencies of {@link GptOnboardingDialog}. */
export interface GptOnboardingInjected {
  hooks: {
    /** Shared Models-page join state, bound by the slot renderer. */
    models: SnapshotStore<ModelsSettingsState>
  }
  /** Shared Models-page join controller. */
  controller: ModelsSettingsStore
  /** Existing wire face reused by the Models credential editor. */
  api: Pick<IApiClient, 'settings' | 'credentials' | 'llm'>
  /** Feature copy. */
  t: (key: keyof typeof en) => string
}

/** Slot owner props plus the feature's injected dependencies. */
export type GptOnboardingDialogProps =
  PropsRuntime<'settings.onboarding'> & InjectFace<GptOnboardingInjected>

/* v8 ignore next 3 -- closed-union defaults only defend future source widening */
function assertNever(_value: never): never {
  throw new Error('unexpected GPT onboarding state')
}

/**
 * Prompt a first-run user for the primary GPT credential while no
 * provider can serve requests and that credential is writable.
 * @param props - settings-shell owner state and Models feature dependencies.
 * @returns the onboarding modal or null when onboarding needs no intervention.
 */
export function GptOnboardingDialog(props: GptOnboardingDialogProps): ReactNode {
  const { complete, controller, useModels, api, t } = props
  const state = useModels(snapshot => snapshot)
  const readiness = onboardingReadiness(state)

  useEffect(() => {
    if (state.status === 'idle') void controller.load()
  }, [controller, state.status])

  useEffect(() => {
    if (
      readiness.kind === 'adapter-absent'
      || readiness.kind === 'provider-ready'
      || readiness.kind === 'dismissed'
      || readiness.kind === 'unavailable'
    ) complete()
  }, [complete, readiness.kind])

  switch (readiness.kind) {
    case 'loading':
    case 'adapter-absent':
    case 'provider-ready':
    case 'dismissed':
    case 'unavailable':
      return null
    case 'credential-missing':
      break
    /* v8 ignore next -- every current readiness variant is handled above */
    default:
      return assertNever(readiness)
  }

  const row = state.rows.find(candidate =>
    candidate.entry.provider === 'gpt-compatible'
    && candidate.entry.settingsNs === 'llm-gpt'
    && candidate.entry.settingsPath.length === 0)
  const namespace = state.namespaces.get('llm-gpt')
  /* v8 ignore next 2 -- credential-missing is derived only from this exact joined row. */
  if (row === undefined || namespace === undefined) return null

  const finishCredential = (_changed: boolean): void => {
    void controller.load()
  }

  const rememberConfigureLater = async (): Promise<string | undefined> => {
    const response = await api.settings.mutate({
      ns: WELCOME_NOTICE_SETTINGS_NAMESPACE,
      ops: [{ op: 'set', path: [GPT_SETUP_DISMISSED_FIELD], value: GPT_SETUP_VERSION }],
    })
    return response.result.ok ? undefined : response.result.error.message
  }

  return (
    <OnboardingModal title={t('onboardingTitle')}>
      <p className={styles.description}>{t('onboardingDescription')}</p>
      <p className={styles.projectNote}>{t('onboardingProjectNote')}</p>
      <p className={styles.support}>
        {t('onboardingSupportBeforeLink')}{' '}
        <a href={MUZE_AFFILIATE_URL} target="_blank" rel="noreferrer">
          {t('onboardingSupportLinkLabel')}
        </a>
        {t('onboardingSupportAfterLink')}
      </p>
      <p className={styles.once}>{t('onboardingSupportOnce')}</p>
      <div className={styles.editor}>
        <ProviderEditor
          provider={row.entry.provider}
          displayName={row.entry.displayName}
          namespace={namespace}
          settingsPath={row.entry.settingsPath}
          api={api}
          t={t}
          readOnly={false}
          hideTitle
          setupOnly
          credentialRequired
          autoFocusCredential
          cancelLabel="onboardingLater"
          submitLabel="onboardingSave"
          submitBusyLabel="onboardingSaving"
          beforeCancel={rememberConfigureLater}
          onClose={finishCredential}
        />
      </div>
    </OnboardingModal>
  )
}
