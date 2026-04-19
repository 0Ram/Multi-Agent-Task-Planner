// ─── Typed API Layer ────────────────────────────────────────────────────────
import type { AIPlanResponse, Plan, Task, TaskStatus, StreamEvent } from './types';

const AI_URL  = import.meta.env.VITE_PYTHON_API_URL || 'http://localhost:8000';
const API_URL = import.meta.env.VITE_NODE_API_URL   || 'http://localhost:3000';

// ─── AI Service ─────────────────────────────────────────────────────────────

export async function generatePlan(
  goal: string,
  deadline: string,
  priority: string,
): Promise<AIPlanResponse> {
  const res = await fetch(`${AI_URL}/generate-plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goal, deadline, priority }),
  });
  if (!res.ok) throw new Error(`AI service error: ${res.status}`);
  return res.json() as Promise<AIPlanResponse>;
}

/**
 * SSE streaming plan generation. Calls the /generate-plan-stream endpoint
 * and invokes `onEvent` for each server-sent event so the UI can update
 * the pipeline stepper in real time.
 */
export async function generatePlanStream(
  goal: string,
  deadline: string,
  priority: string,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const res = await fetch(`${AI_URL}/generate-plan-stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goal, deadline, priority }),
  });

  if (!res.ok) {
    throw new Error(`AI service error: ${res.status}`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    // Parse SSE lines: "data: {...}\n\n"
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('data: ')) {
        try {
          const payload = JSON.parse(trimmed.slice(6)) as StreamEvent;
          onEvent(payload);
        } catch {
          // malformed JSON line — skip
        }
      }
    }
  }

  // Flush remaining buffer
  if (buffer.trim().startsWith('data: ')) {
    try {
      const payload = JSON.parse(buffer.trim().slice(6)) as StreamEvent;
      onEvent(payload);
    } catch {
      // skip
    }
  }
}

// ─── Task API ───────────────────────────────────────────────────────────────

export async function fetchPlans(): Promise<Plan[]> {
  const res = await fetch(`${API_URL}/plans`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json() as Promise<Plan[]>;
}

export async function fetchPlan(id: string): Promise<Plan> {
  const res = await fetch(`${API_URL}/plans/${id}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json() as Promise<Plan>;
}

export async function savePlan(aiData: AIPlanResponse): Promise<Plan> {
  const res = await fetch(`${API_URL}/plans`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal: aiData.goal,
      critique: aiData.critique,
      status: 'done',
      reasoning: aiData.reasoning ?? null,
      tasks: aiData.tasks.map((t) => ({
        title: t.title,
        description: t.description,
        estimated_hours:
          typeof t.estimated_hours === 'number'
            ? t.estimated_hours
            : Number.parseFloat(t.estimate?.replace('h', '') || '1'),
        priority: t.priority,
        dependencies: t.dependencies || [],
        status: 'todo',
      })),
    }),
  });
  if (!res.ok) throw new Error(`Failed to persist plan: ${res.status}`);
  return res.json() as Promise<Plan>;
}

export async function updateTaskStatus(
  taskId: string,
  status: TaskStatus,
): Promise<Task> {
  const res = await fetch(`${API_URL}/tasks/${taskId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error(`Failed to update task: ${res.status}`);
  return res.json() as Promise<Task>;
}

export async function deletePlan(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/plans/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Failed to delete plan: ${res.status}`);
}
