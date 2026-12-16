import { useSyncExternalStore } from 'react';

/**
 * Which password-locked workspaces this browser tab has opened, and which
 * projects belong to a locked workspace at all. Unlock tokens live in
 * sessionStorage, so closing the tab locks every workspace again; the API
 * client sends them with every request, and the office page fills in the
 * locked projects from the workspace list.
 */

const STORAGE_KEY = 'openleira-workspace-unlocks';

type UnlockRecord = { token: string; expiresAt: number };

const readStored = (): Record<string, UnlockRecord> => {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, UnlockRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

let unlocks: Record<string, UnlockRecord> = typeof window === 'undefined' ? {} : readStored();
// Project id → office id of every locked workspace, as last reported by the workspace list.
let lockedProjects: Record<string, string> = {};
let version = 0;
const listeners = new Set<() => void>();

const emit = () => {
  version += 1;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(unlocks));
  } catch {
    // Private windows may refuse storage; the unlock still lasts for this page.
  }
  listeners.forEach((listener) => listener());
};

const isOfficeUnlocked = (officeId: string): boolean => {
  const record = unlocks[officeId];
  return Boolean(record && record.expiresAt > Date.now());
};

/** The `X-Workspace-Unlock` header value for every workspace this tab has opened. Used by the shared API client. */
export function getWorkspaceUnlockHeader(): string {
  const now = Date.now();
  return Object.values(unlocks).filter((record) => record.expiresAt > now).map((record) => record.token).join(',');
}

/** Remembers a successful unlock. Used by the office module's lock screen. */
export function storeWorkspaceUnlock(officeId: string, token: string, expiresAt: number): void {
  unlocks = { ...unlocks, [officeId]: { token, expiresAt } };
  emit();
}

/** Forgets an unlock (the server said it no longer holds). Used by the office module. */
export function forgetWorkspaceUnlock(officeId: string): void {
  if (!unlocks[officeId]) return;
  const { [officeId]: _removed, ...rest } = unlocks;
  unlocks = rest;
  emit();
}

/** Records which projects belong to locked workspaces. Used by the office module from its workspace list. */
export function setLockedWorkspaceProjects(next: Record<string, string>): void {
  const same = Object.keys(next).length === Object.keys(lockedProjects).length
    && Object.entries(next).every(([projectId, officeId]) => lockedProjects[projectId] === officeId);
  if (same) return;
  lockedProjects = next;
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Whether a workspace still needs its password in this tab. Used by the
 * office module's page and by the project-workspace module to keep a locked
 * project's chat, files and terminal closed.
 */
export function useWorkspaceLock(target: { officeId?: string | null; projectId?: string | null }): boolean {
  useSyncExternalStore(subscribe, () => version, () => version);
  const officeId = target.officeId ?? (target.projectId ? lockedProjects[target.projectId] : undefined);
  if (!officeId) return false;
  if (target.officeId && !Object.values(lockedProjects).includes(target.officeId)) {
    // Asked by office id: only locked if the workspace list says so.
    return false;
  }
  return !isOfficeUnlocked(officeId);
}
