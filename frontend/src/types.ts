// ─── Shared TypeScript Interfaces ───────────────────────────────────────────

export type TaskStatus = 'todo' | 'in-progress' | 'done';
export type TaskPriority = 'High' | 'Medium' | 'Low';
export type AgentStage = 'idle' | 'planner' | 'reviewer' | 'saving' | 'done' | 'error';

export interface Reasoning {
  planner?: string;
  reviewer?: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  estimate: string;
  priority: TaskPriority;
  status: TaskStatus;
  dependencies: string[];
}

export interface Plan {
  id: string;
  goal: string;
  status: string;
  critique: string;
  reasoning: Reasoning | null;
  tasks: Task[];
  createdAt: string;
}

/** Raw shape returned by the Python AI service */
export interface AIPlanResponse {
  goal: string;
  critique: string;
  reasoning?: Reasoning | null;
  tasks: Array<{
    id: string;
    title: string;
    description: string;
    estimated_hours?: number;
    estimate?: string;
    priority: TaskPriority;
    dependencies: string[];
  }>;
}

/** SSE event payload shapes */
export type StreamEvent =
  | { stage: 'planner_start' }
  | { stage: 'planner_done'; planner_reasoning: string }
  | { stage: 'reviewer_start' }
  | { stage: 'reviewer_done'; result: AIPlanResponse }
  | { stage: 'error'; result: AIPlanResponse };
