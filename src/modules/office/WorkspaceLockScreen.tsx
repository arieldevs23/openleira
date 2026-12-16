import { Loader2, Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { storeWorkspaceUnlock } from '@/shared/workspaceLocks';

type WorkspaceLockScreenProps = {
  officeId: string;
  workspaceName: string;
  /** Called once the password was right and the unlock is stored. */
  onUnlocked: () => void;
};

/**
 * Asks for a locked workspace's password before anything of it is shown.
 * Rendered by OfficePage in place of the workspace while it is locked.
 */
export default function WorkspaceLockScreen({ officeId, workspaceName, onUnlocked }: WorkspaceLockScreenProps) {
  const { t } = useTranslation('office');
  // The password being typed.
  const [password, setPassword] = useState('');
  // An unlock request in flight.
  const [isBusy, setIsBusy] = useState(false);
  // Why the last attempt failed.
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setError(null);
    try {
      const response = await api.office.unlock(officeId, password);
      if (response.status === 403) {
        throw new Error(t('lock.wrongPassword'));
      }
      if (response.status === 429) {
        throw new Error(t('lock.throttled'));
      }
      const body = await readApiJson<{ data: { token: string; expiresAt: number } }>(response);
      storeWorkspaceUnlock(officeId, body.data.token, body.data.expiresAt);
      setPassword('');
      onUnlocked();
    } catch (unlockError) {
      setError(unlockError instanceof Error ? unlockError.message : String(unlockError));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center p-6" data-testid="office-lock-screen">
      <form onSubmit={(event) => void submit(event)} className="glass-surface flex w-full max-w-sm flex-col gap-3 rounded-[14px] border p-5">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-primary" />
          <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{workspaceName}</h2>
        </div>
        <p className="text-xs text-muted-foreground">{t('lock.intro')}</p>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoFocus
          autoComplete="off"
          aria-label={t('lock.password')}
          placeholder={t('lock.password')}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
        {error && <p className="text-xs text-err">{error}</p>}
        <Button type="submit" size="sm" disabled={isBusy || !password} className="gap-2">
          {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {t('lock.open')}
        </Button>
      </form>
    </div>
  );
}
