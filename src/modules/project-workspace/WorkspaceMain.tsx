import React, { useCallback, useEffect, useRef, type Dispatch, type SetStateAction, useState } from 'react';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ChatInterface } from '@/modules/chat';
import { FileTree } from '@/modules/file-tree';
import { StandaloneShell } from '@/modules/standalone-shell';
import { PluginTabContent } from '@/modules/plugins';
import { BrowserUsePanel, useBrowserUseEnabled } from '@/modules/browser-use';
import { usePaletteOpsRegister } from '@/modules/command-palette';
import { TaskMasterPanel, useTaskMasterProjectSync, useTasksSettings } from '@/modules/task-master';
import { OfficePage } from '@/modules/office';
import type { AppTab, DirectoryRevealRequest, Project, ProjectSession, SessionEstablishedContext, SessionNavigationOptions, SettingsMainTab } from '@/shared/types';
import { useUiPreferences } from '@/shared/context/UiPreferencesContext';
import { api, readApiJson } from '@/shared/api';
import { Button } from '@/shared/ui';
import { setLockedWorkspaceProjects, useWorkspaceLock } from '@/shared/workspaceLocks';
import { isBuiltInWorkspaceProject, isObrolanProject } from '@/shared/utils';
import { useFileOpenResolver } from '@/modules/project-workspace/hooks/useFileOpenResolver';
import { EditorSidebar, useEditorSidebar } from '@/modules/code-editor';
import WorkspaceHeader from '@/modules/project-workspace/WorkspaceHeader';
import WorkspaceTabs from '@/modules/project-workspace/WorkspaceTabs';
import WorkspaceStateView from '@/modules/project-workspace/WorkspaceStateView';
import WorkspaceWelcome from '@/modules/project-workspace/WorkspaceWelcome';
import WorkspaceErrorBoundary from '@/modules/project-workspace/WorkspaceErrorBoundary';

type WorkspaceMainProps = {
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  ws: WebSocket | null;
  sendMessage: (message: unknown) => void;
  isMobile: boolean;
  onMenuClick: () => void;
  isLoading: boolean;
  onNavigateToSession: (targetSessionId: string, options?: SessionNavigationOptions) => void;
  onSessionEstablished: (sessionId: string, context: SessionEstablishedContext) => void;
  onShowSettings: (tab?: SettingsMainTab) => void;
  externalMessageUpdate: number;
  newSessionTrigger: number;
  /** Selects the project the workspace canvas switched to, so files and terminal follow it. */
  onCanvasProjectChange: (projectId: string) => void;
  /** Starts a fresh chat in the selected project while staying in workspace mode (the solo view). */
  onNewSoloChat: () => void;
};

/**
 * Rendered by ProjectMainRegion. Normal mode shows the selected project's
 * active tab (chat, files, shell, tasks, browser or a plugin) with the view
 * rail beside it; workspace mode shows the office module's workspace page,
 * which does not need a selected project.
 */
function WorkspaceMain({
  selectedProject,
  selectedSession,
  activeTab,
  setActiveTab,
  ws,
  sendMessage,
  isMobile,
  onMenuClick,
  isLoading,
  onNavigateToSession,
  onSessionEstablished,
  onShowSettings,
  externalMessageUpdate,
  newSessionTrigger,
  onCanvasProjectChange,
  onNewSoloChat,
}: WorkspaceMainProps) {
  const preferences = useUiPreferences();
  const { showRawParameters, showThinking, sendByCtrlEnter } = preferences;

  const { tasksEnabled, isTaskMasterInstalled } = useTasksSettings();
  const browserUseEnabled = useBrowserUseEnabled();

  useTaskMasterProjectSync(selectedProject);
  // The folder an in-chat `path/` reference asked to reveal. Held as an object
  // so that re-clicking the same folder is a new request the tree acts on.
  const [revealDirectory, setRevealDirectory] = useState<DirectoryRevealRequest | null>(null);

  const shouldShowTasksTab = Boolean(tasksEnabled && isTaskMasterInstalled);
  // Projects are prompted only through their canvas: the chat tab exists for
  // the free-chat workspace, and for reading an agent session opened from the canvas.
  const shouldShowChatTab = !selectedProject || isObrolanProject(selectedProject) || Boolean(selectedSession);
  // The canvas never shows the free-chat or home workspace.
  const canvasProjectId = selectedProject && !isBuiltInWorkspaceProject(selectedProject) ? selectedProject.projectId : null;
  const shouldShowBrowserTab = browserUseEnabled;

  const {
    editingFile,
    editorWidth,
    editorExpanded,
    hasManualWidth,
    resizeHandleRef,
    handleFileOpen,
    handleCloseEditor,
    handleToggleEditorExpand,
    handleResizeStart,
  } = useEditorSidebar({
    selectedProject,
    isMobile,
  });

  // Resolves bare/partial file references (e.g. links inside chat messages) to
  // real project files before opening them in the in-app editor.
  const resolvedFileOpen = useFileOpenResolver(selectedProject, handleFileOpen);

  useEffect(() => {
    if (!shouldShowTasksTab && activeTab === 'tasks') {
      setActiveTab('chat');
    }
  }, [shouldShowTasksTab, activeTab, setActiveTab]);

  useEffect(() => {
    if (!shouldShowBrowserTab && activeTab === 'browser') {
      setActiveTab('chat');
    }
  }, [shouldShowBrowserTab, activeTab, setActiveTab]);

  useEffect(() => {
    if (!shouldShowChatTab && activeTab === 'chat') {
      setActiveTab('files');
    }
  }, [shouldShowChatTab, activeTab, setActiveTab]);

  // Stable so React.memo(ChatInterface) can bail out: an inline arrow here made
  // every WorkspaceMain render re-render the whole chat tree, including during
  // an editor-divider drag.
  const showAllTasks = useCallback(() => {
    setActiveTab('tasks');
  }, [setActiveTab]);

  const openFile = useCallback((filePath: string) => {
    setActiveTab('files');
    handleFileOpen(filePath);
  }, [handleFileOpen, setActiveTab]);

  // Opens the editor side panel in place, keeping the current tab (e.g. chat).
  const openFileInEditor = useCallback((filePath: string, line?: number | null) => {
    resolvedFileOpen(filePath, undefined, line);
  }, [resolvedFileOpen]);

  // Directories cannot be read as text: reveal them in the file tree instead.
  const openDirectory = useCallback((directoryPath: string) => {
    setActiveTab('files');
    setRevealDirectory({ path: directoryPath });
  }, [setActiveTab]);

  // Workspace sessions are ordinary app sessions, so "open" is the regular chat view.
  const openOfficeSession = useCallback((targetSessionId: string) => {
    setActiveTab('chat');
    onNavigateToSession(targetSessionId);
  }, [onNavigateToSession, setActiveTab]);

  // The normal-mode tab to come back to when leaving workspace mode.
  const lastNormalTabRef = useRef<AppTab>(activeTab === 'office' ? 'chat' : activeTab);
  useEffect(() => {
    if (activeTab !== 'office') {
      lastNormalTabRef.current = activeTab;
    }
  }, [activeTab]);

  const handleModeChange = useCallback((workspaceMode: boolean) => {
    setActiveTab(workspaceMode ? 'office' : lastNormalTabRef.current);
  }, [setActiveTab]);

  const openCanvas = useCallback(() => handleModeChange(true), [handleModeChange]);

  // The workspace page's solo view: the regular agent chat in the workspace
  // folder, without the team. Shown once the app has switched to that project;
  // only that project's own session is carried over.
  // A session opened from the URL may not carry its project id; it then belongs to the selected project,
  // which the app selects together with the session.
  const sessionProjectId = selectedSession ? (selectedSession.__projectId ?? selectedProject?.projectId ?? null) : null;
  const soloSessionId = selectedProject && sessionProjectId === selectedProject.projectId ? selectedSession?.id ?? null : null;
  const renderSoloChat = useCallback((projectId: string, onSoloSessionEstablished: (sessionId: string) => void) => {
    if (selectedProject?.projectId !== projectId) {
      return null;
    }
    const soloSession = sessionProjectId === projectId ? selectedSession : null;
    return (
      <ChatInterface
        isActive
        selectedProject={selectedProject}
        selectedSession={soloSession}
        ws={ws}
        sendMessage={sendMessage}
        onFileOpen={handleFileOpen}
        onNavigateToSession={onNavigateToSession}
        onSessionEstablished={(sessionId, context) => {
          onSessionEstablished(sessionId, context);
          onSoloSessionEstablished(sessionId);
        }}
        onShowSettings={onShowSettings}
        showRawParameters={showRawParameters}
        showThinking={showThinking}
        sendByCtrlEnter={sendByCtrlEnter}
        externalMessageUpdate={externalMessageUpdate}
        newSessionTrigger={newSessionTrigger}
        onShowAllTasks={null}
        allowProjectPrompting
      />
    );
  }, [
    externalMessageUpdate,
    handleFileOpen,
    newSessionTrigger,
    onNavigateToSession,
    onSessionEstablished,
    onShowSettings,
    selectedProject,
    selectedSession,
    sendByCtrlEnter,
    sendMessage,
    sessionProjectId,
    showRawParameters,
    showThinking,
    ws,
  ]);

  // An earlier solo chat opens in place: the URL selects the session, the tab stays on the workspace page.
  const openSoloSession = useCallback((sessionId: string) => {
    onNavigateToSession(sessionId);
  }, [onNavigateToSession]);

  // Stable arguments keep usePaletteOpsRegister's effect from tearing down and
  // rewriting the whole palette registry on every render.
  usePaletteOpsRegister({ openFile, openFileInEditor, openDirectory });

  const { t } = useTranslation('office');
  // Learns which projects sit behind a workspace password, even when the
  // workspace page was never opened in this tab.
  useEffect(() => {
    let cancelled = false;
    void api.office.workspaces()
      .then((response) => readApiJson<{ data: { workspaces: Array<{ projectId: string; office: { id: string; isLocked: boolean } }> } }>(response))
      .then((body) => {
        if (!cancelled) {
          setLockedWorkspaceProjects(Object.fromEntries(body.data.workspaces
            .filter((workspace) => workspace.office.isLocked)
            .map((workspace) => [workspace.projectId, workspace.office.id])));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  // A project behind a workspace password keeps its chat, files and terminal closed until it is unlocked.
  const isProjectLocked = useWorkspaceLock({ projectId: selectedProject?.projectId ?? null });

  if (isLoading) {
    return <WorkspaceStateView mode="loading" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  if (activeTab === 'office') {
    return (
      <div className="flex h-full flex-col">
        <WorkspaceHeader
          activeTab={activeTab}
          selectedProject={selectedProject}
          selectedSession={selectedSession}
          shouldShowTasksTab={shouldShowTasksTab}
          isMobile={isMobile}
          onMenuClick={onMenuClick}
          onModeChange={handleModeChange}
        />
        <div className="min-h-0 flex-1 overflow-hidden">
          <WorkspaceErrorBoundary showDetails>
            <OfficePage
              initialProjectId={canvasProjectId}
              onProjectChange={onCanvasProjectChange}
              onOpenSession={openOfficeSession}
              renderSoloChat={renderSoloChat}
              soloSessionId={soloSessionId}
              onOpenSoloSession={openSoloSession}
              onNewSoloChat={onNewSoloChat}
            />
          </WorkspaceErrorBoundary>
        </div>
      </div>
    );
  }

  if (!selectedProject) {
    return (
      <WorkspaceWelcome
        isMobile={isMobile}
        onMenuClick={onMenuClick}
        onShowSettings={onShowSettings}
        onOpenWorkspaceMode={() => handleModeChange(true)}
      />
    );
  }

  if (isProjectLocked && !isBuiltInWorkspaceProject(selectedProject)) {
    return (
      <div className="flex h-full flex-col">
        <WorkspaceHeader
          activeTab={activeTab}
          selectedProject={selectedProject}
          selectedSession={selectedSession}
          shouldShowTasksTab={shouldShowTasksTab}
          isMobile={isMobile}
          onMenuClick={onMenuClick}
          onModeChange={handleModeChange}
        />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center" data-testid="workspace-project-locked">
          <Lock className="h-6 w-6 text-primary" />
          <p className="max-w-sm text-sm text-muted-foreground">{t('lock.projectLocked')}</p>
          <Button size="sm" onClick={() => handleModeChange(true)}>{t('lock.openInWorkspace')}</Button>
        </div>
      </div>
    );
  }

  const viewTabs = (
    <WorkspaceTabs
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      shouldShowTasksTab={shouldShowTasksTab}
      shouldShowBrowserTab={shouldShowBrowserTab}
      shouldShowChatTab={shouldShowChatTab}
      orientation={isMobile ? 'horizontal' : 'vertical'}
    />
  );

  return (
    <div className="flex h-full flex-col">
      <WorkspaceHeader
        activeTab={activeTab}
        selectedProject={selectedProject}
        selectedSession={selectedSession}
        shouldShowTasksTab={shouldShowTasksTab}
        isMobile={isMobile}
        onMenuClick={onMenuClick}
        onModeChange={handleModeChange}
      />
      {isMobile && (
        <div className="scrollbar-hide flex-shrink-0 overflow-x-auto border-b border-border/40 px-3 py-1.5">{viewTabs}</div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!isMobile && (
          <div className="flex flex-shrink-0 flex-col items-center border-r border-border/40 px-1.5 py-2">{viewTabs}</div>
        )}
        <div className={`flex min-h-0 min-w-[200px] flex-col overflow-hidden ${editorExpanded ? 'hidden' : ''} flex-1`}>
          <div className={`h-full ${activeTab === 'chat' ? 'block' : 'hidden'}`}>
            <WorkspaceErrorBoundary showDetails>
              <ChatInterface
                isActive={activeTab === 'chat'}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
                ws={ws}
                sendMessage={sendMessage}
                onFileOpen={handleFileOpen}
                onNavigateToSession={onNavigateToSession}
                onSessionEstablished={onSessionEstablished}
                onShowSettings={onShowSettings}
                showRawParameters={showRawParameters}
                showThinking={showThinking}
                sendByCtrlEnter={sendByCtrlEnter}
                externalMessageUpdate={externalMessageUpdate}
                newSessionTrigger={newSessionTrigger}
                onShowAllTasks={tasksEnabled ? showAllTasks : null}
                onOpenCanvas={openCanvas}
              />
            </WorkspaceErrorBoundary>
          </div>

          {activeTab === 'files' && (
            <div className="h-full overflow-hidden">
              <FileTree
                selectedProject={selectedProject}
                onFileOpen={handleFileOpen}
                revealDirectory={revealDirectory}
              />
            </div>
          )}

          {activeTab === 'shell' && (
            <div className="h-full w-full overflow-hidden">
              <StandaloneShell
                project={selectedProject}
                session={selectedSession}
                showHeader={false}
                isActive={activeTab === 'shell'}
              />
            </div>
          )}

          {shouldShowTasksTab && <TaskMasterPanel isVisible={activeTab === 'tasks'} />}

          {shouldShowBrowserTab && activeTab === 'browser' && (
            <div className="h-full overflow-hidden">
              <BrowserUsePanel isVisible={activeTab === 'browser'} onShowSettings={onShowSettings} />
            </div>
          )}

          {activeTab.startsWith('plugin:') && (
            <div className="h-full overflow-hidden">
              <PluginTabContent
                pluginName={activeTab.replace('plugin:', '')}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
              />
            </div>
          )}
        </div>

        <EditorSidebar
          editingFile={editingFile}
          isMobile={isMobile}
          editorExpanded={editorExpanded}
          editorWidth={editorWidth}
          hasManualWidth={hasManualWidth}
          resizeHandleRef={resizeHandleRef}
          onResizeStart={handleResizeStart}
          onCloseEditor={handleCloseEditor}
          onToggleEditorExpand={handleToggleEditorExpand}
          projectPath={selectedProject.path}
          fillSpace={activeTab === 'files'}
        />
      </div>
    </div>
  );
}

export default React.memo(WorkspaceMain);
