import { Lock, LockOpen } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';
import type { Office, OfficePermissionMode } from '@/shared/types';
import { storeWorkspaceUnlock } from '@/shared/workspaceLocks';

/** The shortest workspace password the server accepts. */
const MINIMUM_LOCK_PASSWORD_LENGTH = 4;

const PERMISSION_MODES: OfficePermissionMode[] = ['bypassPermissions', 'acceptEdits', 'default'];

type OfficeSettingsModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  office: Office;
  onSave: (changes: { name: string; maxParallel: number; permissionMode: OfficePermissionMode }) => Promise<void>;
};

/**
 * Office settings: name, parallel limit, the permission mode every office
 * session runs with, and the workspace password.
 */
export default function OfficeSettingsModal({ open, onOpenChange, office, onSave }: OfficeSettingsModalProps) {
  const { t } = useTranslation('office');
  // Office name being edited.
  const [name, setName] = useState(office.name);
  // Parallel session limit being edited.
  const [maxParallel, setMaxParallel] = useState(office.maxParallel);
  // Permission mode being edited.
  const [permissionMode, setPermissionMode] = useState<OfficePermissionMode>(office.permissionMode);
  // Save in flight.
  const [isSaving, setIsSaving] = useState(false);
  // Server validation error.
  const [error, setError] = useState<string | null>(null);
  // New workspace password and its repeat, for locking or changing the password.
  const [lockPassword, setLockPassword] = useState('');
  const [lockRepeat, setLockRepeat] = useState('');
  // A lock change in flight, and what it said.
  const [isLocking, setIsLocking] = useState(false);
  const [lockMessage, setLockMessage] = useState<{ text: string; isError: boolean } | null>(null);

  /** Sets or changes the password (then opens the workspace in this tab with it), or removes it with null. */
  const changeLock = async (password: string | null) => {
    if (password !== null && (password.length < MINIMUM_LOCK_PASSWORD_LENGTH || password !== lockRepeat)) {
      setLockMessage({
        text: password.length < MINIMUM_LOCK_PASSWORD_LENGTH ? t('lock.tooShort', { count: MINIMUM_LOCK_PASSWORD_LENGTH }) : t('lock.mismatch'),
        isError: true,
      });
      return;
    }
    setIsLocking(true);
    setLockMessage(null);
    try {
      await readApiJson(await api.office.setLock(office.id, password));
      // After a new password, this tab opens the workspace with it straight away. A removed lock
      // keeps the old unlock around: it is harmless, and dropping it first would briefly lock the page.
      if (password !== null) {
        const unlocked = await readApiJson<{ data: { token: string; expiresAt: number } }>(await api.office.unlock(office.id, password));
        storeWorkspaceUnlock(office.id, unlocked.data.token, unlocked.data.expiresAt);
      }
      setLockPassword('');
      setLockRepeat('');
      // The workspace's new lock state arrives over the office websocket like any other settings change.
      setLockMessage({ text: password === null ? t('lock.removed') : t('lock.saved'), isError: false });
    } catch (lockError) {
      setLockMessage({ text: lockError instanceof Error ? lockError.message : String(lockError), isError: true });
    } finally {
      setIsLocking(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), maxParallel, permissionMode });
      onOpenChange(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-5">
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3">
          <DialogTitle className="not-sr-only text-base font-semibold text-foreground">{t('settings.title')}</DialogTitle>
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">{t('settings.name')}</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">{t('settings.maxParallel')}</span>
            <input
              type="number"
              min={1}
              max={6}
              value={maxParallel}
              onChange={(event) => setMaxParallel(Math.min(6, Math.max(1, Number(event.target.value) || 1)))}
              className="h-9 w-24 rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <span className="block text-[10px] text-muted-foreground">{t('settings.maxParallelHint')}</span>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-muted-foreground">{t('settings.permissionMode')}</span>
            <select
              value={permissionMode}
              onChange={(event) => setPermissionMode(event.target.value as OfficePermissionMode)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              {PERMISSION_MODES.map((mode) => (
                <option key={mode} value={mode}>{t(`settings.modes.${mode}`)}</option>
              ))}
            </select>
            <span className="block text-[10px] text-muted-foreground">{t(`settings.modeHints.${permissionMode}`)}</span>
          </label>
          <fieldset className="space-y-1.5 rounded-[10px] border border-border p-2.5" data-testid="office-settings-lock">
            <legend className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
              {office.isLocked ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3" />}
              {office.isLocked ? t('lock.lockedTitle') : t('lock.unlockedTitle')}
            </legend>
            <p className="text-[10px] text-muted-foreground">{t('lock.settingsHint')}</p>
            <input
              type="password"
              value={lockPassword}
              onChange={(event) => setLockPassword(event.target.value)}
              autoComplete="new-password"
              placeholder={office.isLocked ? t('lock.newPassword') : t('lock.password')}
              aria-label={office.isLocked ? t('lock.newPassword') : t('lock.password')}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <input
              type="password"
              value={lockRepeat}
              onChange={(event) => setLockRepeat(event.target.value)}
              autoComplete="new-password"
              placeholder={t('lock.repeat')}
              aria-label={t('lock.repeat')}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={isLocking || !lockPassword} onClick={() => void changeLock(lockPassword)}>
                {office.isLocked ? t('lock.change') : t('lock.lockNow')}
              </Button>
              {office.isLocked && (
                <Button type="button" size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={isLocking} onClick={() => void changeLock(null)}>
                  {t('lock.remove')}
                </Button>
              )}
            </div>
            {lockMessage && <p className={lockMessage.isError ? 'text-xs text-err' : 'text-xs text-ok'}>{lockMessage.text}</p>}
          </fieldset>
          {error && <p className="text-xs text-err">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className="h-8 px-3 text-xs" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" className="h-8 px-3 text-xs" disabled={isSaving || !name.trim()}>
              {isSaving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
