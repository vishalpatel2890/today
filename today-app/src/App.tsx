import { useState, useEffect, useCallback, useRef } from 'react'
import { addDays, startOfDay } from 'date-fns'
import type { Task } from './types'
import type { TimerConflict } from './lib/timerSync'
import { Header } from './components/Header'
import { EditModeToggle } from './components/EditModeToggle'
import { TabBar, type TabId } from './components/TabBar'
import { TodayView } from './views/TodayView'
import { TomorrowView } from './views/TomorrowView'
import { DeferredView } from './views/DeferredView'
import { TaskDndProvider } from './components/TaskDndProvider'
import { ToastContainer } from './components/Toast'
import { ToastProvider, useToast } from './contexts/ToastContext'
import { AiContextProvider } from './contexts/AiContextContext'
import { db } from './lib/db'
import { restoreAiContext } from './lib/aiContext'
import { useTasks } from './hooks/useTasks'
import { useAuth } from './hooks/useAuth'
import { useAutoSurface } from './hooks/useAutoSurface'
import { useTimeTrackingHotkeys } from './hooks/useTimeTrackingHotkeys'
import { useCompletedTasksHotkey } from './hooks/useCompletedTasksHotkey'
import { TimeTrackingButton } from './components/time-tracking/TimeTrackingButton'
import { TimeTrackingModal } from './components/time-tracking/TimeTrackingModal'
import { LinkEmailModal } from './components/LinkEmailModal'
import { TimeInsightsModal } from './components/time-tracking/TimeInsightsModal'
import { CompletedTasksModal } from './components/CompletedTasksModal'

const TAB_LABELS: Record<TabId, string> = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  deferred: 'Deferred',
}

/** The date a task gets when it is dropped on a tab */
const getDateForTab = (tab: TabId): string | null => {
  if (tab === 'deferred') return null
  const today = startOfDay(new Date())
  return (tab === 'today' ? today : addDays(today, 1)).toISOString()
}

/**
 * Inner App component that uses toast context
 * Separated to allow useToast hook to work within ToastProvider
 */
const AppContent = () => {
  const [activeTab, setActiveTab] = useState<TabId>('today')
  // Task icons are hidden until asked for, and hidden again on every launch
  const [isEditing, setIsEditing] = useState(false)
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false)
  const [isTimeTrackingOpen, setIsTimeTrackingOpen] = useState(false)
  const [isTimerRunning, setIsTimerRunning] = useState(false)
  const [isInsightsModalOpen, setIsInsightsModalOpen] = useState(false)
  const [isCompletedModalOpen, setIsCompletedModalOpen] = useState(false)
  const { user, isLoading: isAuthLoading, isLinked, linkEmail, linkingStatus, linkingError, resetLinkingStatus, otpStatus, otpError, pendingEmail, verifyOtp, resendOtp, resetOtpStatus } = useAuth()
  const { tasks, categories, addTask, insertTask, completeTask, uncompleteTask, undoCompleteTask, deleteTask, updateTask, updateNotes, reorderTasks, addCategory, newTaskIds, storageError, isHydrated } = useTasks(user?.id ?? null)
  const { addToast } = useToast()

  // AC-4.2.5: Auto-surface tasks based on date on app load
  const { todayTasks, tomorrowTasks, deferredTasks } = useAutoSurface(tasks)

  // Time tracking hotkey handlers (Story 1.1, 2.1)
  const handleOpenTracking = useCallback(() => {
    // Close insights modal if open, then toggle tracking modal (AC3)
    setIsInsightsModalOpen(false)
    setIsTimeTrackingOpen(prev => !prev)
  }, [])

  const handleOpenInsights = useCallback(() => {
    // Close tracking modal if open, then toggle insights modal (Story 2.1 AC3)
    setIsTimeTrackingOpen(false)
    setIsInsightsModalOpen(prev => !prev)
  }, [])

  // Register global hotkeys (AC1, AC2, AC4, AC5, AC6)
  useTimeTrackingHotkeys(handleOpenTracking, handleOpenInsights)

  // Completed tasks modal handler (Story: Completed Tasks View)
  const handleOpenCompleted = useCallback(() => {
    setIsCompletedModalOpen(prev => !prev)
  }, [])

  // Register Cmd+Opt+D hotkey for completed tasks modal (AC1)
  useCompletedTasksHotkey(handleOpenCompleted)

  // Handler for uncompleting a task with toast notification (AC6)
  const handleUncompleteTask = useCallback((id: string) => {
    uncompleteTask(id)
    addToast('Task restored to Today')
  }, [uncompleteTask, addToast])

  // Latest tasks for the handlers below, which stay stable so cards don't re-render
  const tasksRef = useRef(tasks)
  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])

  const handleCompleteTask = useCallback((id: string) => {
    completeTask(id)
    addToast('Task completed', { action: { label: 'Undo', onClick: () => undoCompleteTask(id) } })
  }, [completeTask, undoCompleteTask, addToast])

  // No confirmation step: deleting is instant and can be undone
  const handleDeleteTask = useCallback(async (id: string) => {
    const task = tasksRef.current.find(t => t.id === id)
    if (!task) return
    deleteTask(id)
    // The server deletes a task's AI context with it, so undo has to bring back both
    const aiContext = await db.aiContext.filter(entry => entry.task_id === id).toArray().catch(() => [])
    addToast('Task deleted', {
      action: {
        label: 'Undo',
        onClick: async () => {
          await insertTask(task)
          await restoreAiContext(aiContext)
        },
      },
    })
  }, [deleteTask, insertTask, addToast])

  /** Change a task's date or category by dropping it somewhere, with a way back */
  const moveTask = useCallback((
    task: Task,
    to: { deferredTo: string | null; category: string | null },
    destination: string
  ) => {
    updateTask(task.id, task.text, to.deferredTo, to.category)
    addToast(`Moved to ${destination}`, {
      action: {
        label: 'Undo',
        onClick: () => updateTask(task.id, task.text, task.deferredTo, task.category),
      },
    })
  }, [updateTask, addToast])

  const handleMoveToTab = useCallback((task: Task, tab: TabId) => {
    moveTask(task, { deferredTo: getDateForTab(tab), category: task.category }, TAB_LABELS[tab])
  }, [moveTask])

  const handleMoveToCategory = useCallback((task: Task, category: string | null) => {
    moveTask(task, { deferredTo: task.deferredTo, category }, category ?? 'Other')
  }, [moveTask])

  const handleTimerConflict = useCallback(({ kept, dropped }: TimerConflict) => {
    addToast(`Two timers were running. Kept the earlier one, "${kept}", not "${dropped}".`, { duration: 8000 })
  }, [addToast])

  // AC-4.3.3: Show toast when localStorage quota is exceeded
  useEffect(() => {
    if (storageError) {
      addToast('Storage full. Some data may not save.', { type: 'error' })
    }
  }, [storageError, addToast])

  // Show loading state while auth initializes
  if (isAuthLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    )
  }

  const renderView = () => {
    switch (activeTab) {
      case 'today':
        return (
          <TodayView
            tasks={todayTasks}
            categories={categories}
            onAddTask={addTask}
            onCompleteTask={handleCompleteTask}
            onDeleteTask={handleDeleteTask}
            onUpdateTask={updateTask}
            onCreateCategory={addCategory}
            onNotesUpdate={updateNotes}
            newTaskIds={newTaskIds}
          />
        )
      case 'tomorrow':
        return (
          <TomorrowView
            tasks={tomorrowTasks}
            categories={categories}
            onCompleteTask={handleCompleteTask}
            onDeleteTask={handleDeleteTask}
            onUpdateTask={updateTask}
            onCreateCategory={addCategory}
            onNotesUpdate={updateNotes}
          />
        )
      case 'deferred':
        return (
          <DeferredView
            tasks={deferredTasks}
            categories={categories}
            onComplete={handleCompleteTask}
            onDelete={handleDeleteTask}
            onUpdate={updateTask}
            onCreateCategory={addCategory}
            onNotesUpdate={updateNotes}
          />
        )
    }
  }

  return (
    <AiContextProvider userId={user?.id ?? null}>
      <div className="min-h-screen bg-background" data-editing={isEditing || undefined}>
        <div className="mx-auto max-w-[600px] px-4 sm:px-6">
          <Header
            isLinked={isLinked}
            email={user?.email}
            onSyncClick={() => setIsLinkModalOpen(true)}
            userId={user?.id ?? null}
          />
          <TaskDndProvider
            onReorder={reorderTasks}
            onMoveToTab={handleMoveToTab}
            onMoveToCategory={handleMoveToCategory}
          >
            <TabBar
              activeTab={activeTab}
              counts={{
                today: todayTasks.length,
                tomorrow: tomorrowTasks.length,
                deferred: deferredTasks.length,
              }}
              onTabChange={setActiveTab}
            />
            {/* Rendered once local data is in, so the empty state doesn't flash */}
            <main className="pb-28 pt-4">{isHydrated && renderView()}</main>
          </TaskDndProvider>
        </div>
        <TimeTrackingButton isTracking={isTimerRunning} onClick={handleOpenTracking} />
        <EditModeToggle isEditing={isEditing} onToggle={() => setIsEditing(prev => !prev)} />
        {/* Toast notifications - AC-4.3.4: bottom-center, AC-4.3.7: stacked */}
        <ToastContainer />
        {/* Time tracking modal - Story 1.1, 1.2, Epic 4 sync */}
        <TimeTrackingModal
          isOpen={isTimeTrackingOpen}
          onClose={() => setIsTimeTrackingOpen(false)}
          onOpenInsights={handleOpenInsights}
          onTrackingChange={setIsTimerRunning}
          tasks={tasks}
          userId={user?.id ?? null}
          onTimerConflict={handleTimerConflict}
        />
        {/* Mounted while open, so each opening starts fresh with current data */}
        {/* Link email modal - AC-5.1.7 */}
        {isLinkModalOpen && (
          <LinkEmailModal
            isOpen
            onClose={() => setIsLinkModalOpen(false)}
            onSubmit={linkEmail}
            status={linkingStatus}
            error={linkingError}
            onReset={resetLinkingStatus}
            otpStatus={otpStatus}
            otpError={otpError}
            pendingEmail={pendingEmail}
            onVerifyOtp={verifyOtp}
            onResendOtp={resendOtp}
            onResetOtp={resetOtpStatus}
          />
        )}
        {/* Time insights modal - Story 2.1, 3.3, data isolation fix */}
        {isInsightsModalOpen && (
          <TimeInsightsModal
            isOpen
            onClose={() => setIsInsightsModalOpen(false)}
            userId={user?.id ?? null}
            tasks={tasks}
          />
        )}
        {/* Completed tasks modal - Story: Completed Tasks View (AC1-AC10) */}
        {isCompletedModalOpen && (
          <CompletedTasksModal
            isOpen
            onClose={() => setIsCompletedModalOpen(false)}
            tasks={tasks}
            onUncomplete={handleUncompleteTask}
            onUpdateNotes={updateNotes}
          />
        )}
      </div>
    </AiContextProvider>
  )
}

/**
 * Main App component with ToastProvider wrapper
 */
export const App = () => {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  )
}
