import {
  ArrowRight,
  Building2,
  Cpu,
  FolderPlus,
  Loader2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Plug,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import AgentPanel from '@/modules/office/AgentPanel';
import CasePanel from '@/modules/office/CasePanel';
import CoordinatorDock, { type CoordinatorDockMode } from '@/modules/office/CoordinatorDock';
import MessagesPanel from '@/modules/office/MessagesPanel';
import OfficeCanvas from '@/modules/office/OfficeCanvas';
import ResultFilesPanel from '@/modules/office/ResultFilesPanel';
import ShapePanel from '@/modules/office/ShapePanel';
import SimpleView from '@/modules/office/SimpleView';
import SoloView from '@/modules/office/SoloView';
import WorkspaceLockScreen from '@/modules/office/WorkspaceLockScreen';
import SkillNodePanel from '@/modules/office/SkillNodePanel';
import UsagePanel from '@/modules/office/UsagePanel';
import WorkspaceSidebar from '@/modules/office/WorkspaceSidebar';
import { useAnalyses } from '@/modules/office/hooks/useAnalyses';
import { useCaseDetail } from '@/modules/office/hooks/useCaseDetail';
import { useCaseUsage } from '@/modules/office/hooks/useCaseUsage';
import { useInstalledSkills } from '@/modules/office/hooks/useInstalledSkills';
import { useOffice } from '@/modules/office/hooks/useOffice';
import { OFFICE_PROVIDER_LABELS, useOfficeProviders } from '@/modules/office/hooks/useOfficeProviders';
import { useProviderModelCatalog } from '@/modules/office/hooks/useProviderModelCatalog';
import { useWorkspaces } from '@/modules/office/hooks/useWorkspaces';
import AddWorkspaceModal from '@/modules/office/modals/AddWorkspaceModal';
import ConfirmModal from '@/modules/office/modals/ConfirmModal';
import DivisionModal from '@/modules/office/modals/DivisionModal';
import ModelWizardModal from '@/modules/office/modals/ModelWizardModal';
import OfficeSettingsModal from '@/modules/office/modals/OfficeSettingsModal';
import PermissionWarningModal from '@/modules/office/modals/PermissionWarningModal';
import SkillPickerModal from '@/modules/office/modals/SkillPickerModal';
import type { CanvasPoint } from '@/modules/office/utils/officeCanvasLayout';
import { isOpenWork, type WorkTarget } from '@/modules/office/utils/workItems';
import { ProviderLoginModal } from '@/modules/provider-auth';
import { api, readApiJson } from '@/shared/api';
import { OFFICE_CHAT_DOCK_STORAGE_KEY, OFFICE_COLLAPSED_PANELS_STORAGE_KEY } from '@/shared/constants';
import { Button } from '@/shared/ui';
import type { LLMProvider, OfficeDivision, OfficeModelGroup, OfficeSelection, OfficeTask, OfficeWorkspaceSummary } from '@/shared/types';
import { cn } from '@/shared/utils';
import { forgetWorkspaceUnlock, setLockedWorkspaceProjects, useWorkspaceLock } from '@/shared/workspaceLocks';

/** Below this width the sidebar and the right panel turn into drawers. */
const NARROW_LAYOUT_QUERY = '(max-width: 899px)';
const SELECTED_WORKSPACE_KEY = 'office-selected-project';
const COLLAPSED_PANELS_KEY = OFFICE_COLLAPSED_PANELS_STORAGE_KEY;
const CHAT_DOCK_KEY = OFFICE_CHAT_DOCK_STORAGE_KEY;
const VIEW_MODE_KEY = 'office-view-mode';

/**
 * How a workspace is shown: the guided simple view (default), the full canvas
 * with every control, or solo: one plain agent chat in the workspace folder,
 * without the team.
 */
type ViewMode = 'simple' | 'full' | 'solo';

const VIEW_MODES: ViewMode[] = ['simple', 'full', 'solo'];

const VIEW_MODE_LABEL_KEYS: Record<ViewMode, string> = {
  simple: 'simple.viewSimple',
  full: 'simple.viewFull',
  solo: 'simple.viewSolo',
};

const readViewMode = (): ViewMode => {
  try {
    const stored = window.localStorage.getItem(VIEW_MODE_KEY);
    return VIEW_MODES.find((mode) => mode === stored) ?? 'simple';
  } catch {
    return 'simple';
  }
};

/** Models whose name marks a balanced everyday choice; used when the user is not asked to pick. */
const BALANCED_MODEL = /sonnet|gpt-5(?!.*(mini|nano))|auto/i;

/**
 * The model a new team starts with when the user is not asked to choose: the
 * first connected provider's balanced model, else its first one. Null while no
 * connected provider lists a model.
 */
const pickDefaultModel = (groups: OfficeModelGroup[]): { provider: LLMProvider; model: string } | null => {
  const group = groups.find((candidate) => candidate.options.length > 0);
  if (!group) {
    return null;
  }
  const option = group.options.find((candidate) => BALANCED_MODEL.test(candidate.value) || BALANCED_MODEL.test(candidate.label)) ?? group.options[0];
  return { provider: group.provider, model: option.value };
};

const readDockMode = (): CoordinatorDockMode => {
  try {
    const stored = window.localStorage.getItem(CHAT_DOCK_KEY);
    return stored === 'hidden' || stored === 'expanded' ? stored : 'collapsed';
  } catch {
    return 'collapsed';
  }
};

type CollapsedPanels = { left: boolean; right: boolean };

const readCollapsedPanels = (): CollapsedPanels => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(COLLAPSED_PANELS_KEY) ?? '{}') as Partial<CollapsedPanels>;
    return { left: stored.left === true, right: stored.right === true };
  } catch {
    return { left: false, right: false };
  }
};

type CaseTab = 'result' | 'files' | 'usage';

/** Tracks whether the viewport is in the narrow (drawer) layout. */
function useIsNarrowLayout(): boolean {
  const readMatch = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_LAYOUT_QUERY).matches
    : false);
  // Mirrors the media query so the side columns can switch between column and drawer.
  const [isNarrow, setIsNarrow] = useState(readMatch);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const query = window.matchMedia(NARROW_LAYOUT_QUERY);
    const update = () => setIsNarrow(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  return isNarrow;
}

const readStoredWorkspace = (): string | null => {
  try {
    return window.localStorage.getItem(SELECTED_WORKSPACE_KEY);
  } catch {
    return null;
  }
};

type OfficePageProps = {
  /**
   * The project the user opened (a project is prompted only through its
   * canvas). It is shown even before it has a workspace, with the offer to
   * make one; null falls back to the last workspace on screen.
   */
  initialProjectId: string | null;
  /** Tells the app which project the canvas shows, so files and terminal in normal mode follow it. */
  onProjectChange?: (projectId: string) => void;
  /** Opens a workspace session in the regular chat view. */
  onOpenSession: (sessionId: string) => void;
  /**
   * The regular agent chat for a project, shown by the solo view. Supplied by
   * the project-workspace module, which owns the chat connection; null while
   * the app has not switched to that project yet. `onSessionEstablished` is
   * told the id of a chat the solo view just started, for its history.
   */
  renderSoloChat?: (projectId: string, onSessionEstablished: (sessionId: string) => void) => ReactNode;
  /** The app's open session when it belongs to the project shown; the solo view highlights it. */
  soloSessionId?: string | null;
  /** Opens an earlier solo chat in place, staying in workspace mode. */
  onOpenSoloSession?: (sessionId: string) => void;
  /** Starts a fresh solo chat in the project shown, dropping the open session. */
  onNewSoloChat?: () => void;
};

/**
 * Workspace mode: every workspace (an AI team working in one app folder) in
 * its own sidebar, the selected workspace's canvas in the middle, and the
 * case result, files, tokens or the picked agent on the right. Rendered by
 * the project-workspace module in place of the project sidebar and tabs.
 */
export default function OfficePage({
  initialProjectId,
  onProjectChange,
  onOpenSession,
  renderSoloChat,
  soloSessionId,
  onOpenSoloSession,
  onNewSoloChat,
}: OfficePageProps) {
  const { t, i18n } = useTranslation('office');
  const { workspaces, error: workspacesError } = useWorkspaces();
  const { analyses, forgetProject } = useAnalyses();
  const isNarrow = useIsNarrowLayout();

  // The workspace on screen, by its project folder id.
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() => initialProjectId ?? readStoredWorkspace());

  // The last workspace reported to the app, so it is reported once per pick
  // rather than again whenever the app's callback is recreated.
  const reportedProjectIdRef = useRef<string | null>(null);

  // A project opened from elsewhere in the app takes over the canvas.
  useEffect(() => {
    reportedProjectIdRef.current = null;
    if (initialProjectId) {
      setSelectedProjectId(initialProjectId);
    }
  }, [initialProjectId]);

  // The workspace the user picked or just made; it counts as listed before the list reloads.
  const pickedProjectIdRef = useRef<string | null>(null);

  // Falls back to a listed workspace when the remembered one is gone (or none was remembered);
  // the project the user opened stays, even without a workspace yet.
  useEffect(() => {
    if (!workspaces || workspaces.length === 0) {
      return;
    }
    const isKnown = selectedProjectId !== null
      && (selectedProjectId === initialProjectId
        || selectedProjectId === pickedProjectIdRef.current
        || workspaces.some((workspace) => workspace.projectId === selectedProjectId));
    if (!isKnown) {
      setSelectedProjectId(workspaces[0].projectId);
    }
  }, [initialProjectId, selectedProjectId, workspaces]);

  // Keeps the app's selected project on the canvas's one. Read through a ref:
  // reporting back when the opened project changes would undo that pick.
  const initialProjectIdRef = useRef(initialProjectId);
  useEffect(() => {
    initialProjectIdRef.current = initialProjectId;
  }, [initialProjectId]);
  useEffect(() => {
    if (selectedProjectId && selectedProjectId !== initialProjectIdRef.current && selectedProjectId !== reportedProjectIdRef.current) {
      reportedProjectIdRef.current = selectedProjectId;
      onProjectChange?.(selectedProjectId);
    }
  }, [selectedProjectId, onProjectChange]);

  const selectWorkspace = (projectId: string) => {
    pickedProjectIdRef.current = projectId;
    setSelectedProjectId(projectId);
  };

  // Remembers the workspace on screen however it was picked (sidebar, or a project opened elsewhere), so a reload comes back to it.
  useEffect(() => {
    if (!selectedProjectId) {
      return;
    }
    try {
      window.localStorage.setItem(SELECTED_WORKSPACE_KEY, selectedProjectId);
    } catch {
      // Not remembered in private windows.
    }
  }, [selectedProjectId]);

  const { snapshot, loadState, loadError, reload, actions } = useOffice(selectedProjectId);
  const modelCatalog = useProviderModelCatalog();
  const providers = useOfficeProviders();
  const selectedWorkspace = workspaces?.find((workspace) => workspace.projectId === selectedProjectId) ?? null;

  // Tells the rest of the app which projects sit behind a workspace password.
  useEffect(() => {
    if (!workspaces) return;
    setLockedWorkspaceProjects(Object.fromEntries(workspaces
      .filter((workspace) => workspace.office.isLocked)
      .map((workspace) => [workspace.projectId, workspace.office.id])));
  }, [workspaces]);
  const lockedOfficeId = selectedWorkspace?.office.isLocked ? selectedWorkspace.office.id : null;
  // The selected workspace has a password and this tab has not opened it yet.
  const isWorkspaceLocked = useWorkspaceLock({ officeId: lockedOfficeId });
  // An unlock the server no longer honours (it restarted, or the password changed) is dropped, so the lock screen returns.
  useEffect(() => {
    if (loadState === 'error' && lockedOfficeId) {
      forgetWorkspaceUnlock(lockedOfficeId);
    }
  }, [loadState, lockedOfficeId]);
  // Leaving a locked workspace locks it again, so the next person to open it meets the password screen.
  useEffect(() => () => {
    if (lockedOfficeId) {
      forgetWorkspaceUnlock(lockedOfficeId);
    }
  }, [lockedOfficeId]);
  const installedSkills = useInstalledSkills(snapshot?.office.projectPath ?? '');

  // The case shown in the canvas and the right panel; follows the newest case until the user picks one.
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  // What the right panel shows: the case, a division/agent, its messages, an arrow, or the skills layer.
  const [selection, setSelection] = useState<OfficeSelection>({ type: 'case' });
  // Which view of the case the right panel shows.
  const [caseTab, setCaseTab] = useState<CaseTab>('result');
  // Narrow layout only: whether the sidebar drawer is open.
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  // Narrow layout only: whether the right drawer is open.
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  // Whether the provider + model setup is open (also opened once while setup is unfinished).
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  // The wizard step to open on; unset lets the wizard choose from the connected providers.
  const [wizardStep, setWizardStep] = useState<'providers' | 'models' | undefined>(undefined);
  // "Add agent" dialog: undefined = closed, null = automatic place, a point = where the canvas was right-clicked.
  const [newDivisionAt, setNewDivisionAt] = useState<CanvasPoint | null | undefined>(undefined);
  // Whether the workspace settings dialog is open.
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // Whether the add-workspace dialog is open.
  const [isAddOpen, setIsAddOpen] = useState(false);
  // The background analysis the add-workspace dialog reopens, if it was opened from the sidebar.
  const [resumeAnalysisId, setResumeAnalysisId] = useState<string | null>(null);
  // The case waiting on the one-time bypass-permissions warning before it starts.
  // Work waiting on the one-time bypass-permissions warning: a draft case to start, or new work to hand out.
  const [pendingStart, setPendingStart] = useState<
    { kind: 'case'; caseId: string } | { kind: 'work'; items: string[]; divisionId: string | null } | null
  >(null);
  // Which side columns are folded away to give the canvas room (desktop only); remembered per browser.
  const [collapsed, setCollapsed] = useState<CollapsedPanels>(readCollapsedPanels);
  // The skill copied with Ctrl+C on the canvas; kept here so it can be pasted into another workspace.
  const [skillClipboard, setSkillClipboard] = useState<string | null>(null);
  // "Add skill here": where on the canvas the picked skill goes; undefined while the picker is closed.
  const [skillPickerAt, setSkillPickerAt] = useState<CanvasPoint | undefined>(undefined);
  // Where the chat dock sends the next message; null follows the selected work (an open question gets the answer).
  const [workTargetChoice, setWorkTargetChoice] = useState<WorkTarget | null>(null);
  // How much of the coordinator chat is shown over the canvas; remembered per browser.
  const [dockMode, setDockModeState] = useState<CoordinatorDockMode>(readDockMode);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  // The simple guided view or the full canvas; remembered per browser so it stays where the user left it.
  const [viewMode, setViewModeState] = useState<ViewMode>(readViewMode);
  // The automatic model setup is running, or why it failed; the simple view shows both.
  const [autoSetup, setAutoSetup] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const autoSetupOfficeRef = useRef<string | null>(null);

  const openSoloSession = useCallback((sessionId: string) => onOpenSoloSession?.(sessionId), [onOpenSoloSession]);

  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // Not remembered in private windows.
    }
  };

  const setDockMode = (mode: CoordinatorDockMode) => {
    setDockModeState(mode);
    try {
      window.localStorage.setItem(CHAT_DOCK_KEY, mode);
    } catch {
      // Not remembered in private windows.
    }
  };
  // A delete waiting for confirmation.
  const [pendingDelete, setPendingDelete] = useState<
    { kind: 'workspace'; workspace: OfficeWorkspaceSummary } | { kind: 'division'; division: OfficeDivision } | null
  >(null);
  // "Create workspace" for a folder that has none, in flight.
  const [isCreating, setIsCreating] = useState(false);
  // Error from a page-level action, shown in a banner.
  const [pageError, setPageError] = useState<string | null>(null);
  const autoWizardOfficeRef = useRef<string | null>(null);

  // Nothing of a locked workspace is shown until its password is given.
  const office = isWorkspaceLocked ? null : snapshot?.office ?? null;
  const divisions = useMemo(() => (isWorkspaceLocked ? [] : snapshot?.divisions ?? []), [isWorkspaceLocked, snapshot?.divisions]);
  const flow = useMemo(() => snapshot?.flow ?? [], [snapshot?.flow]);
  const cases = useMemo(() => snapshot?.cases ?? [], [snapshot?.cases]);
  const missingModelAgents = divisions.filter((division) => division.agent.enabled && (!division.agent.provider || !division.agent.model));
  const connectedProviders = providers.connected;
  // Only a logged-in provider's models are offered; the others could not run.
  const modelGroups = useMemo(
    () => modelCatalog.filter((group) => connectedProviders.includes(group.provider)),
    [connectedProviders, modelCatalog],
  );
  const providersChecked = !providers.isChecking;
  const noProviderConnected = providersChecked && connectedProviders.length === 0;
  const disconnectedProviders = providersChecked
    ? [...new Set(divisions
      .filter((division) => division.agent.enabled && division.agent.provider && !connectedProviders.includes(division.agent.provider))
      .map((division) => division.agent.provider as LLMProvider))]
    : [];

  // Until the user picks one: the newest work waiting on the user, else the newest running one, else
  // the newest queued one, else the newest of all.
  const activeCaseId = cases.some((caseItem) => caseItem.id === selectedCaseId)
    ? selectedCaseId
    : (cases.find((caseItem) => caseItem.status === 'waiting_user')
      ?? cases.find((caseItem) => caseItem.status === 'running')
      ?? cases.find(isOpenWork)
      ?? cases[0])?.id ?? null;
  const detail = useCaseDetail(office?.id ?? null, activeCaseId);
  const caseItem = detail?.case ?? cases.find((candidate) => candidate.id === activeCaseId) ?? null;
  const tasks = detail?.tasks ?? [];
  const messages = detail?.messages ?? [];
  const usage = useCaseUsage(office?.id ?? null, activeCaseId);
  const usageByDivision = useMemo(() => {
    const totals = new Map<string, number>();
    for (const session of usage?.sessions ?? []) {
      if (session.divisionId) {
        totals.set(session.divisionId, (totals.get(session.divisionId) ?? 0) + session.total);
      }
    }
    return totals;
  }, [usage]);

  const defaultModel = useMemo(() => pickDefaultModel(modelGroups), [modelGroups]);

  /** Gives every agent that has no model the default one, so nobody has to choose models to start. */
  const applyAutomaticModels = async () => {
    if (!defaultModel) {
      setAutoSetup({ busy: false, error: t('simple.setup.autoFailed', { message: t('wizard.noModels') }) });
      return;
    }
    setAutoSetup({ busy: true, error: null });
    try {
      await actions.assignModels(missingModelAgents.map((division) => ({
        agentId: division.agent.id,
        provider: defaultModel.provider,
        model: defaultModel.model,
      })));
      setAutoSetup({ busy: false, error: null });
    } catch (error) {
      setAutoSetup({ busy: false, error: t('simple.setup.autoFailed', { message: error instanceof Error ? error.message : String(error) }) });
    }
  };

  // In the simple view the models are picked automatically, once per workspace, as soon as an AI is connected.
  useEffect(() => {
    if (viewMode !== 'simple' || !office || !defaultModel || connectedProviders.length === 0
      || missingModelAgents.length === 0 || autoSetupOfficeRef.current === office.id) {
      return;
    }
    autoSetupOfficeRef.current = office.id;
    void applyAutomaticModels();
    // applyAutomaticModels only reads the values this effect already depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, office, defaultModel, connectedProviders.length, missingModelAgents.length]);

  // The setup wizard opens by itself once per workspace while its setup is unfinished (full view only;
  // the simple view has the same steps inline).
  useEffect(() => {
    if (viewMode !== 'full' || !office || !providersChecked || autoWizardOfficeRef.current === office.id) {
      return;
    }
    if (noProviderConnected || missingModelAgents.length > 0) {
      autoWizardOfficeRef.current = office.id;
      setWizardStep(undefined);
      setIsWizardOpen(true);
    }
  }, [missingModelAgents.length, noProviderConnected, office, providersChecked, viewMode]);

  const openWizard = (step?: 'providers' | 'models') => {
    setWizardStep(step);
    setIsWizardOpen(true);
  };

  // The login shell and the wizard are both modal, so the wizard steps aside while a
  // provider logs in and comes back on the provider step afterwards.
  const connectProvider = (provider: LLMProvider) => {
    setIsWizardOpen(false);
    setIsAddOpen(false);
    providers.openLogin(provider);
  };

  const closeProviderLogin = () => {
    providers.closeLogin();
    openWizard('providers');
  };

  const setPanelCollapsed = (side: 'left' | 'right', value: boolean) => {
    setCollapsed((current) => {
      const next = { ...current, [side]: value };
      try {
        window.localStorage.setItem(COLLAPSED_PANELS_KEY, JSON.stringify(next));
      } catch {
        // Not remembered in private windows.
      }
      return next;
    });
  };

  // Picking something on the canvas brings the right panel back if it was folded away.
  const select = (next: OfficeSelection) => {
    setSelection(next);
    setIsPanelOpen(true);
    if (collapsed.right) {
      setPanelCollapsed('right', false);
    }
  };

  /** Brings the chat dock up, points it at `target` and puts the cursor in its message box. */
  const focusComposer = (target?: WorkTarget) => {
    if (target) {
      setWorkTargetChoice(target);
    }
    if (dockMode === 'hidden') {
      setDockMode('collapsed');
    }
    window.setTimeout(() => composerRef.current?.focus(), 60);
  };

  const selectTask = (task: OfficeTask) => {
    if (task.divisionId) {
      select({ type: 'division', divisionId: task.divisionId, taskId: task.id, focus: 'work' });
    }
  };

  const reportError = (error: unknown) => {
    setPageError(error instanceof Error ? error.message : String(error));
  };

  const createDefaultWorkspace = async () => {
    setIsCreating(true);
    setPageError(null);
    try {
      await actions.createOffice(i18n.language || 'id');
    } catch (error) {
      reportError(error);
    } finally {
      setIsCreating(false);
    }
  };

  const startCaseById = async (caseId: string) => {
    if (!office) {
      return;
    }
    if (office.permissionMode === 'bypassPermissions' && !office.permissionWarningAcknowledged) {
      setPendingStart({ kind: 'case', caseId });
      return;
    }
    await actions.caseAction(caseId, 'start');
  };

  const startCase = async () => {
    if (caseItem) {
      await startCaseById(caseItem.id);
    }
  };

  const needsPermissionWarning = Boolean(office && office.permissionMode === 'bypassPermissions' && !office.permissionWarningAcknowledged);

  /** Hands new work to the workspace and shows the first item of it. */
  const handOutWork = async (items: string[], divisionId: string | null) => {
    const created = await actions.submitWork({ items, divisionId });
    if (created[0]) {
      setSelectedCaseId(created[0].id);
      setSelection({ type: 'case' });
    }
  };

  const submitWork = async (items: string[], divisionId: string | null) => {
    if (needsPermissionWarning) {
      setPendingStart({ kind: 'work', items, divisionId });
      return;
    }
    await handOutWork(items, divisionId);
  };

  const confirmPermissionAndStart = async () => {
    setPageError(null);
    try {
      await actions.updateOffice({ permissionWarningAcknowledged: true });
      if (pendingStart?.kind === 'case') {
        await actions.caseAction(pendingStart.caseId, 'start');
      } else if (pendingStart?.kind === 'work') {
        await handOutWork(pendingStart.items, pendingStart.divisionId);
      }
    } catch (error) {
      reportError(error);
    } finally {
      setPendingStart(null);
    }
  };

  // The dock's target: the user's pick while it still exists, else the answer to an open question of the
  // selected work, else the orchestrator.
  const workTarget: WorkTarget = (() => {
    const choice = workTargetChoice;
    if (choice?.kind === 'team' && divisions.some((division) => division.id === choice.divisionId && division.agent.enabled)) {
      return choice;
    }
    if (choice?.kind === 'note' && cases.some((candidate) => candidate.id === choice.caseId && (candidate.status === 'running' || candidate.status === 'waiting_user'))) {
      return choice;
    }
    if (choice?.kind === 'coordinator') {
      return choice;
    }
    if (caseItem && !caseItem.quickDivisionId && caseItem.status === 'waiting_user' && caseItem.waitingReason === 'question') {
      return { kind: 'note', caseId: caseItem.id };
    }
    return { kind: 'coordinator' };
  })();

  const selectedDivision = selection.type === 'division' || selection.type === 'messages'
    ? divisions.find((division) => division.id === selection.divisionId) ?? null
    : null;

  // ----- right panel -----
  const renderPanel = () => {
    if (!office) {
      return null;
    }
    if (selection.type === 'shape') {
      const shape = snapshot?.shapes?.find((candidate) => candidate.id === selection.shapeId);
      if (shape) {
        return (
          <ShapePanel
            shape={shape}
            onChange={(changes) => { actions.updateShape(shape.id, changes).catch(reportError); }}
            onDelete={() => { actions.deleteShape(shape.id).then(() => setSelection({ type: 'case' })).catch(reportError); }}
          />
        );
      }
    }
    if (selection.type === 'skill') {
      const node = snapshot?.skillNodes.find((candidate) => candidate.id === selection.nodeId);
      if (node) {
        return (
          <SkillNodePanel
            node={node}
            divisions={divisions}
            installedSkills={installedSkills}
            onSelectDivision={(divisionId) => select({ type: 'division', divisionId, focus: 'skills' })}
            onUnlink={(divisionId) => { actions.unlinkSkill(node.id, divisionId).catch(reportError); }}
            onCopy={() => setSkillClipboard(node.skillName)}
            onDelete={() => {
              actions.deleteSkillNode(node.id).then(() => setSelection({ type: 'case' })).catch(reportError);
            }}
          />
        );
      }
    }
    if (selection.type === 'messages' && selectedDivision) {
      return <MessagesPanel division={selectedDivision} divisions={divisions} messages={messages} />;
    }
    if (selection.type === 'edge') {
      const from = divisions.find((division) => division.id === selection.fromDivisionId);
      const to = divisions.find((division) => division.id === selection.toDivisionId);
      if (from && to) {
        return (
          <div className="space-y-3" data-testid="office-edge-panel">
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-foreground">
              {from.name}
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              {to.name}
            </h2>
            <p className="text-xs text-muted-foreground">{t('flow.explain', { from: from.name, to: to.name })}</p>
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 px-3 text-xs"
              onClick={() => {
                actions.deleteFlowEdge(from.id, to.id).then(() => setSelection({ type: 'case' })).catch(reportError);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('menu.deleteArrow')}
            </Button>
          </div>
        );
      }
    }
    if (selection.type === 'division' && selectedDivision) {
      return (
        <AgentPanel
          division={selectedDivision}
          caseItem={caseItem}
          tasks={tasks}
          focusTaskId={selection.taskId}
          focus={selection.focus}
          modelGroups={modelGroups}
          skills={installedSkills}
          actions={actions}
          onDeleted={() => setSelection({ type: 'case' })}
          onOpenSession={onOpenSession}
        />
      );
    }
    if (!caseItem) {
      return <p className="text-sm text-muted-foreground">{t('case.noCaseSelected')}</p>;
    }
    return (
      <div className="flex flex-col gap-3">
        <div role="tablist" aria-label={t('panel.caseViews')} className="flex gap-0.5 rounded-[10px] border border-border bg-muted/40 p-0.5">
          {(['result', 'files', 'usage'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={caseTab === tab}
              onClick={() => setCaseTab(tab)}
              className={cn(
                'flex-1 rounded-[8px] px-2 py-1 text-xs transition-colors',
                caseTab === tab ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
              data-testid={`office-case-tab-${tab}`}
            >
              {t(`panel.${tab}`)}
            </button>
          ))}
        </div>
        {caseTab === 'result' && (
          <CasePanel
            caseItem={caseItem}
            tasks={tasks}
            messages={messages}
            divisions={divisions}
            missingModelAgents={missingModelAgents}
            disconnectedProviders={disconnectedProviders.map((provider) => OFFICE_PROVIDER_LABELS[provider])}
            onConnectProviders={() => openWizard('providers')}
            actions={actions}
            onStart={startCase}
            onOpenWizard={() => openWizard()}
            onSelectTask={selectTask}
            onOpenSession={onOpenSession}
          />
        )}
        {caseTab === 'files' && selectedProjectId && (
          <ResultFilesPanel projectId={selectedProjectId} projectPath={office.projectPath} tasks={tasks} divisions={divisions} />
        )}
        {caseTab === 'usage' && <UsagePanel usage={usage} divisions={divisions} tasks={tasks} />}
      </div>
    );
  };

  // ----- main area -----
  const renderMain = () => {
    if (isWorkspaceLocked && selectedWorkspace) {
      return (
        <WorkspaceLockScreen
          key={selectedWorkspace.office.id}
          officeId={selectedWorkspace.office.id}
          workspaceName={selectedWorkspace.office.name}
          onUnlocked={() => void reload()}
        />
      );
    }
    if (viewMode === 'solo' && selectedProjectId) {
      return (
        <SoloView
          key={selectedProjectId}
          projectId={selectedProjectId}
          activeSessionId={soloSessionId ?? null}
          isNarrow={isNarrow}
          renderChat={(onSessionEstablished) => renderSoloChat?.(selectedProjectId, onSessionEstablished) ?? null}
          onOpenSession={openSoloSession}
          onNewChat={() => onNewSoloChat?.()}
        />
      );
    }
    if (workspaces !== null && workspaces.length === 0 && loadState !== 'ready') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="glass-surface flex h-14 w-14 items-center justify-center rounded-[14px] border">
            <Building2 className="h-7 w-7 text-primary" />
          </div>
          <div className="max-w-md space-y-1.5">
            <h2 className="text-lg font-semibold text-foreground">{t('empty.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('empty.body')}</p>
          </div>
          <Button onClick={() => setIsAddOpen(true)} className="gap-2" data-testid="office-empty-add">
            <FolderPlus className="h-4 w-4" />
            {t('sidebar.addWorkspace')}
          </Button>
        </div>
      );
    }
    if (loadState === 'loading') {
      return (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('loading')}
        </div>
      );
    }
    if (loadState === 'error') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-err">{t('loadError', { message: loadError ?? '' })}</p>
          <Button size="sm" variant="outline" onClick={() => void reload()}>{t('retry')}</Button>
        </div>
      );
    }
    if (!office) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">{selectedProjectId ? t('empty.folderWithout') : t('empty.pick')}</p>
          <div className="flex gap-2">
            {selectedProjectId && (
              <Button size="sm" onClick={() => void createDefaultWorkspace()} disabled={isCreating}>
                {isCreating ? t('empty.creating') : t('empty.create')}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setIsAddOpen(true)}>{t('sidebar.addWorkspace')}</Button>
          </div>
          {pageError && <p className="text-xs text-err">{pageError}</p>}
        </div>
      );
    }
    if (viewMode === 'simple' && selectedProjectId) {
      return (
        <SimpleView
          office={office}
          projectId={selectedProjectId}
          divisions={divisions}
          cases={cases}
          selectedCaseId={activeCaseId}
          tasks={tasks}
          messages={messages}
          setup={{
            connected: connectedProviders,
            statuses: providers.statuses,
            isChecking: providers.isChecking,
            missingModels: missingModelAgents.length,
            isAutoSetting: autoSetup.busy,
            error: autoSetup.error,
            onConnect: connectProvider,
            onRefresh: () => void providers.refresh(),
            onAutoSetup: () => void applyAutomaticModels(),
          }}
          onSubmitWork={(items) => submitWork(items, null)}
          onAnswer={async (caseId, text) => { await actions.postNote(caseId, text); }}
          onSelectCase={(caseId) => { setSelectedCaseId(caseId); setSelection({ type: 'case' }); }}
          onShowTeam={() => setViewMode('full')}
        />
      );
    }
    return (
      <OfficeCanvas
        key={`${office.id}:${activeCaseId ?? 'no-case'}`}
        officeId={office.id}
        projectName={selectedWorkspace?.projectName ?? office.name}
        divisions={divisions}
        flow={flow}
        caseItem={caseItem}
        tasks={tasks}
        messages={messages}
        selection={selection}
        onSelect={select}
        usageByDivision={usageByDivision}
        actions={actions}
        onAddDivisionAt={(position) => setNewDivisionAt(position)}
        onDeleteDivision={(division) => setPendingDelete({ kind: 'division', division })}
        skillNodes={snapshot?.skillNodes ?? []}
        shapes={snapshot?.shapes ?? []}
        installedSkills={installedSkills}
        onAddSkillAt={(position) => setSkillPickerAt(position)}
        skillClipboard={skillClipboard}
        onCopySkill={setSkillClipboard}
        onAnswerQuestion={caseItem ? async (text) => { await actions.postNote(caseItem.id, text); } : undefined}
        onMessageCoordinator={() => focusComposer(
          caseItem && !caseItem.quickDivisionId && (caseItem.status === 'running' || caseItem.status === 'waiting_user')
            ? { kind: 'note', caseId: caseItem.id }
            : { kind: 'coordinator' },
        )}
        onQuickTask={(division) => focusComposer({ kind: 'team', divisionId: division.id })}
      />
    );
  };

  const sidebar = (
    <WorkspaceSidebar
      workspaces={workspaces}
      workspacesError={workspacesError}
      selectedProjectId={selectedProjectId}
      onSelectWorkspace={(projectId) => {
        selectWorkspace(projectId);
        setSelectedCaseId(null);
        setSelection({ type: 'case' });
        setIsSidebarOpen(false);
      }}
      onAddWorkspace={() => { setResumeAnalysisId(null); setIsAddOpen(true); }}
      analyses={analyses}
      onOpenAnalysis={(analysisId) => {
        setResumeAnalysisId(analysisId);
        setIsAddOpen(true);
        setIsSidebarOpen(false);
      }}
      onDismissAnalysis={(analysisId) => {
        api.office.dismissAnalysis(analysisId).then(readApiJson).catch(reportError);
      }}
      onOpenSettings={() => setIsSettingsOpen(true)}
      onDeleteWorkspace={(workspace) => setPendingDelete({ kind: 'workspace', workspace })}
      divisions={divisions}
      selectedDivisionId={selection.type === 'division' ? selection.divisionId : null}
      onSelectDivision={(divisionId) => {
        select({ type: 'division', divisionId });
        setIsSidebarOpen(false);
      }}
    />
  );

  const toolbarButton = (label: string, Icon: typeof Plug, onClick: () => void, testId?: string) => (
    <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-xs" onClick={onClick} title={label} aria-label={label} data-testid={testId}>
      <Icon className="h-3.5 w-3.5" />
      <span className="hidden xl:inline">{label}</span>
    </Button>
  );

  const railButton = (label: string, Icon: typeof Plug, onClick: () => void, testId?: string): ReactNode => (
    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onClick} title={label} aria-label={label} data-testid={testId}>
      <Icon className="h-4 w-4" />
    </Button>
  );

  const bannerClass = 'flex flex-wrap items-center gap-2 border-b border-warn/30 bg-warn/5 px-3 py-1.5 text-xs text-warn';

  return (
    <div className="flex h-full min-h-0" data-testid="office-page">
      {!isNarrow && (collapsed.left ? (
        <aside className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-border/60 py-2" aria-label={t('sidebar.label')} data-testid="office-left-rail">
          {railButton(t('panel.showSidebar'), PanelLeftOpen, () => setPanelCollapsed('left', false), 'office-show-left')}
          {railButton(t('sidebar.addWorkspace'), FolderPlus, () => { setResumeAnalysisId(null); setIsAddOpen(true); })}
        </aside>
      ) : (
        <aside className="relative flex w-[248px] shrink-0 flex-col border-r border-border/60">
          <div className="flex justify-end px-1.5 pt-1">
            {railButton(t('panel.hideSidebar'), PanelLeftClose, () => setPanelCollapsed('left', true), 'office-hide-left')}
          </div>
          <div className="min-h-0 flex-1">{sidebar}</div>
        </aside>
      ))}
      {isNarrow && isSidebarOpen && (
        <>
          <button type="button" aria-label={t('common.close')} className="fixed inset-0 z-30 bg-black/30" onClick={() => setIsSidebarOpen(false)} />
          <aside className="glass-surface-strong fixed inset-y-0 left-0 z-40 w-[min(300px,86vw)] border-r">{sidebar}</aside>
        </>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-1 border-b border-border/60 px-2 py-1.5">
          {isNarrow && (
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setIsSidebarOpen(true)} aria-label={t('sidebar.open')}>
              <Menu className="h-4 w-4" />
            </Button>
          )}
          <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold text-foreground">{office?.name ?? t('sidebar.title')}</h1>
          {selectedProjectId && (
            <div role="group" aria-label={t('simple.viewLabel')} className="mr-1 flex rounded-[10px] border border-border bg-muted/40 p-0.5">
              {VIEW_MODES.map((mode) => (
                  <button
                  key={mode}
                  type="button"
                  aria-pressed={viewMode === mode}
                  onClick={() => setViewMode(mode)}
                  className={cn(
                    'rounded-[8px] px-2.5 py-1 text-xs transition-colors',
                    viewMode === mode ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                  data-testid={`office-view-${mode}`}
                >
                  {t(VIEW_MODE_LABEL_KEYS[mode])}
                </button>
              ))}
            </div>
          )}
          {office && (
            <>
              {viewMode === 'full' && (
                <>
                  {toolbarButton(t('toolbar.providers'), Plug, () => openWizard('providers'))}
                  {toolbarButton(t('toolbar.models'), Cpu, () => openWizard())}
                  {toolbarButton(t('toolbar.addDivision'), Plus, () => setNewDivisionAt(null), 'office-toolbar-add-agent')}
                </>
              )}
              {toolbarButton(t('toolbar.settings'), Settings2, () => setIsSettingsOpen(true))}
              {isNarrow && viewMode === 'full' && (
                <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setIsPanelOpen(true)} aria-label={t('panel.label')}>
                  <PanelRight className="h-4 w-4" />
                </Button>
              )}
            </>
          )}
        </div>

        {office && viewMode === 'full' && (noProviderConnected ? (
          <div data-testid="office-setup-banner" className={bannerClass}>
            <span>{t('providers.noneBanner')}</span>
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => openWizard('providers')}>{t('providers.connectAction')}</button>
          </div>
        ) : disconnectedProviders.length > 0 ? (
          <div data-testid="office-setup-banner" className={bannerClass}>
            <span>{t('providers.disconnectedBanner', { providers: disconnectedProviders.map((provider) => OFFICE_PROVIDER_LABELS[provider]).join(', ') })}</span>
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => openWizard('providers')}>{t('providers.connectAction')}</button>
          </div>
        ) : missingModelAgents.length > 0 && (
          <div data-testid="office-setup-banner" className={bannerClass}>
            <span>{t('missingModels.banner', { count: missingModelAgents.length })}</span>
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => openWizard('models')}>{t('missingModels.action')}</button>
          </div>
        ))}
        {pageError && office && (
          <div className="flex items-center gap-2 border-b border-err/30 bg-err/5 px-3 py-1.5 text-xs text-err">
            <span className="min-w-0 flex-1">{pageError}</span>
            <button type="button" onClick={() => setPageError(null)} aria-label={t('common.close')}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <main className="relative min-h-0 min-w-0 flex-1">
            {renderMain()}
            {office && viewMode === 'full' && (
              <CoordinatorDock
                ref={composerRef}
                cases={cases}
                divisions={divisions}
                selectedCaseId={activeCaseId}
                selectedMessages={messages}
                mode={dockMode}
                onModeChange={setDockMode}
                target={workTarget}
                onTargetChange={setWorkTargetChoice}
                onSelectCase={(caseId) => {
                  setSelectedCaseId(caseId);
                  setSelection({ type: 'case' });
                  setCaseTab('result');
                  setIsPanelOpen(true);
                }}
                onSubmitWork={submitWork}
                onSendNote={async (caseId, text) => { await actions.postNote(caseId, text); }}
              />
            )}
          </main>

          {office && viewMode === 'full' && isNarrow && isPanelOpen && (
            <button type="button" aria-label={t('common.close')} className="fixed inset-0 z-30 bg-black/30 backdrop-blur-[1px]" onClick={() => setIsPanelOpen(false)} />
          )}
          {office && viewMode === 'full' && !isNarrow && collapsed.right && (
            <aside className="flex w-10 shrink-0 flex-col items-center gap-1 border-l border-border/60 py-2" aria-label={t('panel.label')} data-testid="office-right-rail">
              {railButton(t('panel.showPanel'), PanelRightOpen, () => setPanelCollapsed('right', false), 'office-show-right')}
            </aside>
          )}
          {office && viewMode === 'full' && (isNarrow || !collapsed.right) && (
            <aside
              className={cn(
                'flex min-h-0 flex-col',
                isNarrow
                  ? cn(
                    'glass-surface-strong fixed inset-y-0 right-0 z-40 w-[min(420px,92vw)] border-l transition-transform duration-200 ease-out',
                    isPanelOpen ? 'translate-x-0' : 'translate-x-full',
                  )
                  : 'w-[340px] shrink-0 border-l border-border/60',
              )}
              aria-label={t('panel.label')}
              aria-hidden={isNarrow && !isPanelOpen ? true : undefined}
            >
              <div className="flex items-center gap-1 px-2 pt-1.5">
                {selection.type !== 'case' && caseItem && (
                  <button type="button" onClick={() => setSelection({ type: 'case' })} className="px-2 text-[11px] text-primary hover:underline">
                    {t('panel.backToCase')}
                  </button>
                )}
                <span className="flex-1" />
                {isNarrow
                  ? railButton(t('common.close'), X, () => setIsPanelOpen(false))
                  : railButton(t('panel.hidePanel'), PanelRightClose, () => setPanelCollapsed('right', true), 'office-hide-right')}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1">{renderPanel()}</div>
            </aside>
          )}
        </div>
      </div>

      {isWizardOpen && office && (
        <ModelWizardModal
          open
          onOpenChange={setIsWizardOpen}
          divisions={divisions}
          groups={modelGroups}
          providerStatuses={providers.statuses}
          connectedProviders={connectedProviders}
          isCheckingProviders={providers.isChecking}
          onConnectProvider={connectProvider}
          onRefreshProviders={() => void providers.refresh()}
          initialStep={wizardStep}
          defaultChoice={defaultModel}
          onSave={actions.assignModels}
        />
      )}
      {providers.loginProvider && (
        <ProviderLoginModal isOpen provider={providers.loginProvider} onClose={closeProviderLogin} onComplete={providers.onLoginComplete} />
      )}
      {newDivisionAt !== undefined && (
        <DivisionModal
          open
          onOpenChange={(open) => { if (!open) setNewDivisionAt(undefined); }}
          onCreate={async (input) => {
            const division = await actions.createDivision({ ...input, position: newDivisionAt });
            select({ type: 'division', divisionId: division.id, focus: 'model' });
          }}
        />
      )}
      {isSettingsOpen && office && (
        <OfficeSettingsModal
          open
          onOpenChange={setIsSettingsOpen}
          office={office}
          onSave={async (changes) => {
            await actions.updateOffice(changes);
          }}
        />
      )}
      {isAddOpen && (
        <AddWorkspaceModal
          key={resumeAnalysisId ?? 'new'}
          open
          onOpenChange={setIsAddOpen}
          analyses={analyses}
          resumeAnalysisId={resumeAnalysisId}
          onOpenSession={(sessionId) => { setIsAddOpen(false); onOpenSession(sessionId); }}
          locale={i18n.language || 'id'}
          groups={modelGroups}
          onConnectProviders={() => { setIsAddOpen(false); openWizard('providers'); }}
          onReady={(projectId) => {
            forgetProject(projectId);
            selectWorkspace(projectId);
            setSelectedCaseId(null);
            setSelection({ type: 'case' });
            if (projectId === selectedProjectId) {
              void reload();
            }
          }}
        />
      )}
      {skillPickerAt !== undefined && (
        <SkillPickerModal
          skills={installedSkills}
          placedNames={(snapshot?.skillNodes ?? []).map((node) => node.skillName)}
          onCancel={() => setSkillPickerAt(undefined)}
          onPick={async (skillName) => {
            const node = await actions.addSkillNode({
              skillName,
              position: { x: Math.round(skillPickerAt.x), y: Math.round(skillPickerAt.y) },
            });
            setSkillPickerAt(undefined);
            select({ type: 'skill', nodeId: node.id });
          }}
        />
      )}
      {pendingStart && (
        <PermissionWarningModal
          open
          onOpenChange={(open) => {
            if (!open) setPendingStart(null);
          }}
          onConfirm={confirmPermissionAndStart}
        />
      )}
      {pendingDelete?.kind === 'workspace' && (
        <ConfirmModal
          title={t('sidebar.deleteWorkspace')}
          body={t('sidebar.deleteWorkspaceBody', { name: pendingDelete.workspace.office.name, path: pendingDelete.workspace.office.projectPath })}
          confirmLabel={t('sidebar.deleteWorkspace')}
          onCancel={() => setPendingDelete(null)}
          onConfirm={async () => {
            const { workspace } = pendingDelete;
            if (workspace.projectId === selectedProjectId) {
              await actions.deleteOffice();
            } else {
              await readApiJson(await api.office.remove(workspace.office.id));
            }
            setPendingDelete(null);
          }}
        />
      )}
      {pendingDelete?.kind === 'division' && (
        <ConfirmModal
          title={t('menu.deleteDivision')}
          body={t('division.deleteBody', { name: pendingDelete.division.name })}
          confirmLabel={t('division.confirmDelete')}
          onCancel={() => setPendingDelete(null)}
          onConfirm={async () => {
            await actions.deleteDivision(pendingDelete.division.id);
            if (selection.type === 'division' && selection.divisionId === pendingDelete.division.id) {
              setSelection({ type: 'case' });
            }
            setPendingDelete(null);
          }}
        />
      )}
    </div>
  );
}
