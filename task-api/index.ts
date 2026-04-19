import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { z } from 'zod';

const app = express();
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required in task-api/.env');
}

const adapter = new PrismaBetterSqlite3({ url: databaseUrl });
const prisma = new PrismaClient({ adapter });
const PORT = Number(process.env.PORT || 3000);

type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const prioritySchema = z.enum(['High', 'Medium', 'Low']);
const taskStatusSchema = z.enum(['todo', 'in-progress', 'done']);

const taskInputSchema = z.object({
  title: z.string().min(3).max(120),
  description: z.string().min(5).max(400),
  estimated_hours: z.number().positive().max(80).optional(),
  estimate: z.union([z.string(), z.number()]).optional(),
  priority: prioritySchema,
  dependencies: z.array(z.string()).default([]),
  status: taskStatusSchema.default('todo'),
});

const createPlanSchema = z.object({
  goal: z.string().min(3).max(500),
  critique: z.string().max(2000).optional().default(''),
  status: z.string().default('done'),
  tasks: z.array(taskInputSchema).min(1),
  reasoning: z
    .object({
      planner: z.string().optional(),
      reviewer: z.string().optional(),
    })
    .optional(),
});

const updateTaskSchema = z.object({
  status: taskStatusSchema,
});

app.use(cors());
app.use(express.json());

function toEstimate(task: z.infer<typeof taskInputSchema>): string {
  if (typeof task.estimated_hours === 'number') {
    return `${task.estimated_hours}h`;
  }
  if (typeof task.estimate === 'number') {
    return `${task.estimate}h`;
  }
  if (typeof task.estimate === 'string' && task.estimate.trim().length > 0) {
    return task.estimate.trim();
  }
  return '1h';
}

function parseDependencies(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parseReasoning(raw: string | null | undefined): { planner?: string; reviewer?: string } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { planner?: string; reviewer?: string };
    return parsed;
  } catch {
    return null;
  }
}

function normalizePlan(plan: {
  id: string;
  goal: string;
  status: string;
  critique: string | null;
  reasoning?: string | null;
  createdAt: Date;
  updatedAt: Date;
  tasks: {
    id: string;
    title: string;
    description: string;
    estimate: string;
    priority: string;
    status: string;
    dependencies: string;
    planId: string;
    createdAt: Date;
    updatedAt: Date;
  }[];
}) {
  return {
    ...plan,
    reasoning: parseReasoning(plan.reasoning),
    tasks: plan.tasks.map((task) => ({
      ...task,
      dependencies: parseDependencies(task.dependencies),
    })),
  };
}

// POST /plans — create a new plan from agent output
app.post('/plans', async (req, res, next) => {
  try {
    const payload = createPlanSchema.parse(req.body);

    const plan = await prisma.plan.create({
      data: {
        goal: payload.goal,
        critique: payload.critique,
        status: payload.status,
        reasoning: payload.reasoning ? JSON.stringify(payload.reasoning) : null,
        tasks: {
          create: payload.tasks.map((task) => ({
            title: task.title,
            description: task.description,
            estimate: toEstimate(task),
            priority: task.priority,
            status: task.status,
            dependencies: JSON.stringify(task.dependencies),
          })),
        },
      },
      include: { tasks: true },
    });

    res.status(201).json(normalizePlan(plan));
  } catch (error) {
    next(error);
  }
});

// GET /plans/:id — fetch a plan with all tasks
app.get('/plans/:id', async (req, res, next) => {
  try {
    const plan = await prisma.plan.findUnique({
      where: { id: req.params.id },
      include: { tasks: true },
    });

    if (!plan) {
      throw new ApiError(404, 'PLAN_NOT_FOUND', 'Plan not found');
    }

    res.json(normalizePlan(plan));
  } catch (error) {
    next(error);
  }
});

// PATCH /tasks/:id — update task status (todo / in-progress / done)
app.patch('/tasks/:id', async (req, res, next) => {
  try {
    const payload = updateTaskSchema.parse(req.body);

    const task = await prisma.task.update({
      where: { id: req.params.id },
      data: { status: payload.status },
    });

    res.json({
      ...task,
      dependencies: parseDependencies(task.dependencies),
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /plans/:id — delete a plan
app.delete('/plans/:id', async (req, res, next) => {
  try {
    await prisma.plan.delete({
      where: { id: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    next(error);
  }
});

// GET /plans - fetch all plans
app.get('/plans', async (_req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({
      orderBy: { createdAt: 'desc' },
      include: { tasks: true },
    });

    res.json(plans.map(normalizePlan));
  } catch (error) {
    next(error);
  }
});

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use((error: unknown, _req: Request, res: Response<ApiErrorBody>, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request payload',
        details: error.flatten(),
      },
    });
  }

  const prismaCode = (error as { code?: string }).code;
  if (prismaCode === 'P2025') {
    return res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Resource not found',
      },
    });
  }

  if (error instanceof ApiError) {
    return res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
      },
    });
  }

  console.error(error);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Unexpected server error',
    },
  });
});

app.listen(PORT, () => {
  console.log(`Task API listening on port ${PORT}`);
});
