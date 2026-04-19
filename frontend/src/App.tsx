import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock,
  FileText,
  GitBranch,
  History,
  Layers,
  LoaderCircle,
  Play,
  Sparkles,
  Target,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import type { AgentStage, AIPlanResponse, Plan, StreamEvent, Task, TaskPriority, TaskStatus } from './types';
import { deletePlan, fetchPlans, generatePlanStream, savePlan, updateTaskStatus } from './api';

// ─── Animation Variants ─────────────────────────────────────────────────────

const fadeUp = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] as const } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.25 } },
};

const stagger = {
  visible: { transition: { staggerChildren: 0.06 } },
};

const cardPop = {
  hidden: { opacity: 0, scale: 0.95 },
  visible: { opacity: 1, scale: 1, transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] as const } },
};

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function totalHours(tasks: Task[]): string {
  const sum = tasks.reduce((acc, t) => {
    const n = parseFloat(t.estimate?.replace('h', '') || '0');
    return acc + (isNaN(n) ? 0 : n);
  }, 0);
  return `${sum}h`;
}

// ─── App ────────────────────────────────────────────────────────────────────

function App() {
  // Form state
  const [goal, setGoal] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [deadline, setDeadline] = useState('');

  // Agent pipeline state
  const [stage, setStage] = useState<AgentStage>('idle');
  const [plannerReasoning, setPlannerReasoning] = useState('');
  const [error, setError] = useState('');

  // Plan state
  const [plans, setPlans] = useState<Plan[]>([]);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);

  const currentPlan = useMemo(
    () => plans.find((p) => p.id === activePlanId) ?? null,
    [plans, activePlanId],
  );

  const taskMap = useMemo(() => {
    const map = new Map<string, Task>();
    currentPlan?.tasks.forEach((t) => map.set(t.id, t));
    return map;
  }, [currentPlan]);

  // ── Load plans on mount ──
  useEffect(() => {
    loadPlans();
  }, []);

  const loadPlans = useCallback(async () => {
    try {
      const data = await fetchPlans();
      setPlans(data);
      if (data.length > 0 && !activePlanId) {
        setActivePlanId(data[0].id);
      }
    } catch {
      // API might not be running yet — that's fine
    }
  }, [activePlanId]);

  // ── Generate plan via SSE stream ──
  async function handleGeneratePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!goal.trim()) return;

    setError('');
    setStage('planner');
    setPlannerReasoning('');

    let aiResult: AIPlanResponse | null = null;

    try {
      await generatePlanStream(goal, deadline, priority, (event: StreamEvent) => {
        switch (event.stage) {
          case 'planner_start':
            setStage('planner');
            break;
          case 'planner_done':
            setPlannerReasoning(event.planner_reasoning);
            break;
          case 'reviewer_start':
            setStage('reviewer');
            break;
          case 'reviewer_done':
            aiResult = event.result;
            break;
          case 'error':
            aiResult = event.result;
            break;
        }
      });

      if (!aiResult) throw new Error('No result from AI service');

      // Save to Task API
      setStage('saving');
      const saved = await savePlan(aiResult);

      setPlans((prev) => [saved, ...prev]);
      setActivePlanId(saved.id);
      setStage('done');
      setGoal('');
      setDeadline('');
    } catch {
      setStage('error');
      setError('Failed to generate plan. Ensure AI service and Task API are running.');
    }
  }

  // ── Cycle task status ──
  async function cycleTaskStatus(taskId: string, currentStatus: TaskStatus) {
    if (!currentPlan) return;

    const next: TaskStatus =
      currentStatus === 'todo' ? 'in-progress' : currentStatus === 'in-progress' ? 'done' : 'todo';

    const snapshot = plans;
    setPlans((prev) =>
      prev.map((plan) =>
        plan.id === currentPlan.id
          ? { ...plan, tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, status: next } : t)) }
          : plan,
      ),
    );

    try {
      await updateTaskStatus(taskId, next);
    } catch {
      setPlans(snapshot);
      setError('Could not update task status.');
    }
  }

  // ── Delete plan ──
  async function handleDeletePlan(planId: string) {
    try {
      await deletePlan(planId);
      setPlans((prev) => prev.filter((p) => p.id !== planId));
      if (activePlanId === planId) {
        const remaining = plans.filter((p) => p.id !== planId);
        setActivePlanId(remaining.length > 0 ? remaining[0].id : null);
      }
    } catch {
      setError('Could not delete plan.');
    }
  }

  // ── Pipeline step state helpers ──
  function stepState(targetStage: AgentStage): 'idle' | 'active' | 'completed' | 'error' {
    const order: AgentStage[] = ['planner', 'reviewer', 'done'];
    const currentIdx = order.indexOf(stage);
    const targetIdx = order.indexOf(targetStage);

    if (stage === 'error') return 'error';
    if (stage === 'idle') return 'idle';
    if (targetIdx < currentIdx) return 'completed';
    if (stage === 'done' && targetStage === 'done') return 'completed';
    if (targetIdx === currentIdx) return 'active';
    if (stage === 'saving' && targetStage === 'done') return 'active';
    if (stage === 'saving' && targetStage !== 'done') return 'completed';
    return 'idle';
  }

  function connectorState(afterStage: AgentStage): boolean {
    const order: AgentStage[] = ['planner', 'reviewer', 'done'];
    const currentIdx = order.indexOf(stage);
    const afterIdx = order.indexOf(afterStage);
    if (stage === 'saving') return afterStage !== 'done';
    return currentIdx > afterIdx;
  }

  // ── Task status icon ──
  function StatusIcon({ status }: { status: TaskStatus }) {
    if (status === 'done') return <CheckCircle2 size={14} />;
    if (status === 'in-progress') return <Clock size={14} />;
    return <Circle size={14} />;
  }

  // ── Compute stats ──
  const stats = useMemo(() => {
    if (!currentPlan) return null;
    const tasks = currentPlan.tasks;
    return {
      total: tasks.length,
      todo: tasks.filter((t) => t.status === 'todo').length,
      inProgress: tasks.filter((t) => t.status === 'in-progress').length,
      done: tasks.filter((t) => t.status === 'done').length,
      hours: totalHours(tasks),
    };
  }, [currentPlan]);

  const isGenerating = stage === 'planner' || stage === 'reviewer' || stage === 'saving';

  return (
    <div className="app-shell">
      {/* ── Hero ── */}
      <header className="hero">
        <h1 className="hero-title">
          <BrainCircuit size={30} /> Multi-Agent Task Planner
        </h1>
        <p className="hero-subtitle">
          Type a high-level goal and two AI agents — a <strong>Planner</strong> and a{' '}
          <strong>Reviewer</strong> — will collaborate to produce a structured, dependency-aware
          execution plan.
        </p>
      </header>

      {/* ── Goal Input Form ── */}
      <motion.section className="glass-card" initial="hidden" animate="visible" variants={fadeUp}>
        <form className="goal-form" onSubmit={handleGeneratePlan}>
          <label className="form-label">
            Goal
            <textarea
              className="form-textarea"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Build and launch a portfolio website in 10 days"
              rows={3}
              required
            />
          </label>

          <div className="form-row">
            <label className="form-label">
              Priority
              <select
                className="form-select"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
              >
                <option value="High">🔴 High</option>
                <option value="Medium">🟡 Medium</option>
                <option value="Low">🟢 Low</option>
              </select>
            </label>

            <label className="form-label">
              Deadline (optional)
              <div className="input-icon-wrap">
                <CalendarDays size={16} />
                <input
                  type="text"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  placeholder="e.g. 10 days"
                />
              </div>
            </label>
          </div>

          <button type="submit" className="btn-primary" disabled={isGenerating}>
            {isGenerating ? (
              <>
                <LoaderCircle size={16} className="spin" />
                {stage === 'planner' ? 'Planner thinking...' : stage === 'reviewer' ? 'Reviewer refining...' : 'Saving plan...'}
              </>
            ) : (
              <>
                <Play size={16} /> Generate Plan
              </>
            )}
          </button>

          {/* Pipeline Stepper — only when active */}
          {stage !== 'idle' && (
            <motion.div className="pipeline-stepper" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              {/* Step 1: Planner */}
              <div className="pipeline-step">
                <div className={`step-icon ${stepState('planner')}`}>
                  {stepState('planner') === 'active' ? (
                    <LoaderCircle size={20} className="spin" />
                  ) : stepState('planner') === 'completed' ? (
                    <CheckCircle2 size={20} />
                  ) : (
                    <Sparkles size={20} />
                  )}
                </div>
                <span className={`step-label ${stepState('planner')}`}>Planner</span>
              </div>

              {/* Connector 1→2 */}
              <div className={`step-connector ${connectorState('planner') ? 'completed' : ''}`} />

              {/* Step 2: Reviewer */}
              <div className="pipeline-step">
                <div className={`step-icon ${stepState('reviewer')}`}>
                  {stepState('reviewer') === 'active' ? (
                    <LoaderCircle size={20} className="spin" />
                  ) : stepState('reviewer') === 'completed' ? (
                    <CheckCircle2 size={20} />
                  ) : (
                    <GitBranch size={20} />
                  )}
                </div>
                <span className={`step-label ${stepState('reviewer')}`}>Reviewer</span>
              </div>

              {/* Connector 2→3 */}
              <div className={`step-connector ${connectorState('reviewer') ? 'completed' : ''}`} />

              {/* Step 3: Done */}
              <div className="pipeline-step">
                <div className={`step-icon ${stepState('done')}`}>
                  {stepState('done') === 'active' || stage === 'saving' ? (
                    <LoaderCircle size={20} className="spin" />
                  ) : stepState('done') === 'completed' ? (
                    <CheckCircle2 size={20} />
                  ) : (
                    <Target size={20} />
                  )}
                </div>
                <span className={`step-label ${stepState('done')}`}>Done</span>
              </div>
            </motion.div>
          )}

          {/* Planner reasoning preview (shown while reviewer is working) */}
          {plannerReasoning && stage === 'reviewer' && (
            <motion.div
              className="reasoning-card"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
            >
              <h3><Sparkles size={16} /> Planner Reasoning</h3>
              <p>{plannerReasoning}</p>
            </motion.div>
          )}

          {stage === 'done' && (
            <motion.p className="msg-success" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <CheckCircle2 size={16} /> Plan generated and saved successfully.
            </motion.p>
          )}

          {error && (
            <motion.div className="msg-error" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <AlertTriangle size={16} /> {error}
              <button
                type="button"
                onClick={() => setError('')}
                style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: '0 0.25rem', marginLeft: 'auto' }}
              >
                <X size={14} />
              </button>
            </motion.div>
          )}
        </form>
      </motion.section>

      {/* ── Main Content: Sidebar + Plan View ── */}
      {plans.length > 0 && (
        <div className="main-layout">
          {/* Plan History Sidebar */}
          <aside className="plan-sidebar">
            <div className="plan-sidebar-title">
              <History size={14} /> Plan History
            </div>
            <AnimatePresence>
              {plans.map((plan) => (
                <motion.button
                  key={plan.id}
                  type="button"
                  className={`plan-item ${plan.id === activePlanId ? 'active' : ''}`}
                  onClick={() => setActivePlanId(plan.id)}
                  variants={cardPop}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  layout
                >
                  <FileText size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div className="plan-item-content">
                    <div className="plan-item-goal">{plan.goal}</div>
                    <div className="plan-item-meta">
                      <span>{plan.tasks.length} tasks</span>
                      <span>·</span>
                      <span>{formatDate(plan.createdAt)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="plan-delete-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeletePlan(plan.id);
                    }}
                    title="Delete plan"
                  >
                    <Trash2 size={14} />
                  </button>
                </motion.button>
              ))}
            </AnimatePresence>
          </aside>

          {/* Active Plan View */}
          <div className="plan-content-grid">
            {currentPlan ? (
              <>
                {/* Goal + Stats */}
                <motion.section className="glass-card" variants={fadeUp} initial="hidden" animate="visible">
                  <div className="plan-goal-header">
                    <h2 className="plan-goal-text">{currentPlan.goal}</h2>
                    {stats && (
                      <div className="stats-bar">
                        <div className="stat-item">
                          <Layers size={14} /> <span className="stat-value">{stats.total}</span> tasks
                        </div>
                        <div className="stat-item">
                          <Timer size={14} /> <span className="stat-value">{stats.hours}</span> total
                        </div>
                        <div className="stat-item">
                          <CheckCircle2 size={14} /> <span className="stat-value">{stats.done}</span> done
                        </div>
                        <div className="stat-item">
                          <Clock size={14} /> <span className="stat-value">{stats.inProgress}</span> active
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Reviewer Critique */}
                  {currentPlan.critique && (
                    <motion.div className="critique-card" variants={fadeUp}>
                      <h3><AlertTriangle size={16} /> Reviewer Critique</h3>
                      <p>{currentPlan.critique}</p>
                    </motion.div>
                  )}

                  {/* Agent Reasoning */}
                  {(currentPlan.reasoning?.planner || currentPlan.reasoning?.reviewer) && (
                    <div className="reasoning-grid">
                      <div className="reasoning-card">
                        <h3><Sparkles size={16} /> Planner Reasoning</h3>
                        <p>{currentPlan.reasoning?.planner || 'Not available.'}</p>
                      </div>
                      <div className="reasoning-card">
                        <h3><GitBranch size={16} /> Reviewer Reasoning</h3>
                        <p>{currentPlan.reasoning?.reviewer || 'Not available.'}</p>
                      </div>
                    </div>
                  )}
                </motion.section>

                {/* Kanban Board */}
                <motion.section className="glass-card" variants={fadeUp} initial="hidden" animate="visible">
                  <h2 className="section-title"><Layers size={20} /> Task Board</h2>
                  <p className="section-subtitle">Click a task card to cycle its status: todo → in-progress → done</p>
                  <div className="kanban-board">
                    {(['todo', 'in-progress', 'done'] as TaskStatus[]).map((column) => {
                      const columnTasks = currentPlan.tasks.filter((t) => t.status === column);
                      return (
                        <div key={column} className="kanban-column">
                          <div className={`kanban-column-header ${column}`}>
                            <StatusIcon status={column} />
                            {column === 'todo' ? 'To Do' : column === 'in-progress' ? 'In Progress' : 'Done'}
                            <span className="column-count">{columnTasks.length}</span>
                          </div>
                          <AnimatePresence mode="popLayout">
                            {columnTasks.map((task) => (
                              <motion.button
                                key={task.id}
                                type="button"
                                className="task-card"
                                onClick={() => void cycleTaskStatus(task.id, task.status)}
                                variants={cardPop}
                                initial="hidden"
                                animate="visible"
                                exit="exit"
                                layout
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.4rem' }}>
                                  <div className="task-card-title">{task.title}</div>
                                  <span className={`priority-badge ${task.priority.toLowerCase()}`}>
                                    {task.priority}
                                  </span>
                                </div>
                                <div className="task-card-desc">{task.description}</div>
                                <div className="task-card-footer">
                                  <span className="task-estimate">
                                    <Timer size={12} /> {task.estimate}
                                  </span>
                                  <span className={`task-status-icon ${task.status}`}>
                                    <StatusIcon status={task.status} />
                                  </span>
                                </div>
                              </motion.button>
                            ))}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </div>
                </motion.section>

                {/* Dependency Tree */}
                <motion.section className="glass-card" variants={fadeUp} initial="hidden" animate="visible">
                  <h2 className="section-title"><GitBranch size={20} /> Dependency Tree</h2>
                  <p className="section-subtitle">Shows blocking dependencies between tasks</p>
                  <motion.div className="dep-tree" variants={stagger} initial="hidden" animate="visible">
                    {currentPlan.tasks.map((task) => (
                      <motion.div key={task.id} className="dep-node" variants={fadeUp}>
                        <span className="dep-node-id">{task.id}</span>
                        <div className="dep-node-body">
                          <div className="dep-node-title">{task.title}</div>
                          {task.dependencies.length > 0 ? (
                            <div className="dep-chips">
                              {task.dependencies.map((dep) => (
                                <span key={`${task.id}-${dep}`} className="dep-chip">
                                  {dep} <ArrowRight size={10} /> {taskMap.get(dep)?.title || dep}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="dep-none">No blocking dependencies</div>
                          )}
                        </div>
                      </motion.div>
                    ))}
                  </motion.div>
                </motion.section>
              </>
            ) : (
              <div className="glass-card empty-plan">
                <BrainCircuit size={48} />
                <p>Select a plan from the sidebar or generate a new one to get started.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Empty state when no plans at all */}
      {plans.length === 0 && stage === 'idle' && (
        <motion.div className="glass-card empty-plan" initial="hidden" animate="visible" variants={fadeUp}>
          <BrainCircuit size={48} />
          <p>Enter a goal above and click <strong>Generate Plan</strong> to create your first AI-powered task plan.</p>
        </motion.div>
      )}
    </div>
  );
}

export default App;
