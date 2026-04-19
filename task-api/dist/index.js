"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const client_1 = require("@prisma/client");
const adapter_better_sqlite3_1 = require("@prisma/adapter-better-sqlite3");
const zod_1 = require("zod");
const app = (0, express_1.default)();
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
    throw new Error('DATABASE_URL is required in task-api/.env');
}
const adapter = new adapter_better_sqlite3_1.PrismaBetterSqlite3({ url: databaseUrl });
const prisma = new client_1.PrismaClient({ adapter });
const PORT = Number(process.env.PORT || 3000);
class ApiError extends Error {
    status;
    code;
    details;
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}
const prioritySchema = zod_1.z.enum(['High', 'Medium', 'Low']);
const taskStatusSchema = zod_1.z.enum(['todo', 'in-progress', 'done']);
const taskInputSchema = zod_1.z.object({
    title: zod_1.z.string().min(3).max(120),
    description: zod_1.z.string().min(5).max(400),
    estimated_hours: zod_1.z.number().positive().max(80).optional(),
    estimate: zod_1.z.union([zod_1.z.string(), zod_1.z.number()]).optional(),
    priority: prioritySchema,
    dependencies: zod_1.z.array(zod_1.z.string()).default([]),
    status: taskStatusSchema.default('todo'),
});
const createPlanSchema = zod_1.z.object({
    goal: zod_1.z.string().min(3).max(500),
    critique: zod_1.z.string().max(2000).optional().default(''),
    status: zod_1.z.string().default('done'),
    tasks: zod_1.z.array(taskInputSchema).min(1),
    reasoning: zod_1.z
        .object({
        planner: zod_1.z.string().optional(),
        reviewer: zod_1.z.string().optional(),
    })
        .optional(),
});
const updateTaskSchema = zod_1.z.object({
    status: taskStatusSchema,
});
app.use((0, cors_1.default)());
app.use(express_1.default.json());
function toEstimate(task) {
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
function parseDependencies(raw) {
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
    }
    catch {
        return [];
    }
}
function parseReasoning(raw) {
    if (!raw)
        return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed;
    }
    catch {
        return null;
    }
}
function normalizePlan(plan) {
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
    }
    catch (error) {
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
    }
    catch (error) {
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
    }
    catch (error) {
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
    }
    catch (error) {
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
    }
    catch (error) {
        next(error);
    }
});
app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
});
app.use((error, _req, res, _next) => {
    if (error instanceof zod_1.z.ZodError) {
        return res.status(400).json({
            error: {
                code: 'VALIDATION_ERROR',
                message: 'Invalid request payload',
                details: error.flatten(),
            },
        });
    }
    const prismaCode = error.code;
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
