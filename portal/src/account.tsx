import { useState } from 'react'
import { api } from './api'
import { t } from './i18n'
import { FormError, Line, notify, Panel, PasswordInput } from './ui'

export function AccountPassword({ onClose }: { onClose(): void }) {
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const submit = async () => {
    if (next !== again) throw new FormError(t('account.mismatch'))
    await api('/password', 'POST', { old, new: next })
    notify(t('account.changed'))
    onClose()
  }
  return (
    <Panel title={t('account.password')} onClose={onClose} onSubmit={submit} draft={[old, next, again]}>
      <Line label={t('account.old')} required><PasswordInput value={old} onChange={setOld} autoFocus /></Line>
      <Line label={t('account.new')} hint={t('password.min')} required><PasswordInput value={next} onChange={setNext} fresh /></Line>
      <Line label={t('account.again')} required><PasswordInput value={again} onChange={setAgain} fresh /></Line>
    </Panel>
  )
}
