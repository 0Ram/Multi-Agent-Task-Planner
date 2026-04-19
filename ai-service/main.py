import os
import json
import asyncio
from typing import Literal
import logging

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq
from pydantic import BaseModel, Field

load_dotenv()
logger = logging.getLogger("ai-service")

app = FastAPI(title="AI Service — Multi-Agent Planner", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ──────────────────────────────────────────────────────────────────────────────
# Schemas
# ──────────────────────────────────────────────────────────────────────────────

class GoalRequest(BaseModel):
    goal: str = Field(min_length=3, max_length=1000)
    deadline: str = Field(default="", max_length=100)
    priority: Literal["High", "Medium", "Low"] = "Medium"


class PlannerTask(BaseModel):
    id: str = Field(description='Unique task ID such as "t1"')
    title: str = Field(min_length=3)
    description: str = Field(min_length=10)
    estimated_hours: float = Field(gt=0, le=500)
    priority: Literal["High", "Medium", "Low"]
    dependencies: list[str] = Field(default_factory=list)


class PlannerOutput(BaseModel):
    tasks: list[PlannerTask] = Field(min_length=1)
    reasoning_summary: str = Field(min_length=5)


class ReviewerOutput(BaseModel):
    critique: str = Field(min_length=5)
    revised_tasks: list[PlannerTask] = Field(min_length=1)
    reasoning_summary: str = Field(min_length=5)


class GeneratePlanResponse(BaseModel):
    goal: str
    critique: str
    tasks: list[PlannerTask]
    reasoning: dict


# ──────────────────────────────────────────────────────────────────────────────
# Fallback / Mock
# ──────────────────────────────────────────────────────────────────────────────

def build_mock_plan(goal: str) -> GeneratePlanResponse:
    tasks = [
        PlannerTask(
            id="t1",
            title="Clarify scope and success criteria",
            description="Define the exact outcome, quality bar, and completion criteria for the goal.",
            estimated_hours=2,
            priority="High",
            dependencies=[],
        ),
        PlannerTask(
            id="t2",
            title="Break work into milestones",
            description="Create milestone buckets to split the goal into manageable phases with clear deliverables.",
            estimated_hours=2,
            priority="High",
            dependencies=["t1"],
        ),
        PlannerTask(
            id="t3",
            title="Implement core deliverables",
            description="Build the main outputs needed to satisfy the core functional scope of the goal.",
            estimated_hours=10,
            priority="High",
            dependencies=["t2"],
        ),
        PlannerTask(
            id="t4",
            title="Validation and testing",
            description="Test critical flows, fix defects, and verify quality criteria are met before launch.",
            estimated_hours=4,
            priority="Medium",
            dependencies=["t3"],
        ),
        PlannerTask(
            id="t5",
            title="Final review, risk check, and launch prep",
            description="Run a risk review, validate dependencies, and finalize launch readiness with clear owners.",
            estimated_hours=4,
            priority="Medium",
            dependencies=["t4"],
        ),
    ]
    return GeneratePlanResponse(
        goal=goal,
        critique="Generated using fallback mode because external LLM call failed or was unavailable.",
        tasks=tasks,
        reasoning={
            "planner": "Fallback planner created a phased sequence from scoping to launch readiness.",
            "reviewer": "Fallback reviewer strengthened launch risk checks and dependency clarity.",
        },
    )


def build_mock_planner_output() -> PlannerOutput:
    return PlannerOutput(
        tasks=[
            PlannerTask(id="t1", title="Clarify scope and success criteria",
                        description="Define the exact outcome, quality bar, and completion criteria for the goal.",
                        estimated_hours=2, priority="High", dependencies=[]),
            PlannerTask(id="t2", title="Break work into milestones",
                        description="Create milestone buckets to split the goal into manageable phases with clear deliverables.",
                        estimated_hours=2, priority="High", dependencies=["t1"]),
            PlannerTask(id="t3", title="Implement core deliverables",
                        description="Build the main outputs needed to satisfy the core functional scope of the goal.",
                        estimated_hours=10, priority="High", dependencies=["t2"]),
            PlannerTask(id="t4", title="Validation and testing",
                        description="Test critical flows, fix defects, and verify quality criteria are met before launch.",
                        estimated_hours=4, priority="Medium", dependencies=["t3"]),
            PlannerTask(id="t5", title="Final review and launch prep",
                        description="Prepare release checklist, documentation, and a final readiness review before completion.",
                        estimated_hours=3, priority="Medium", dependencies=["t4"]),
        ],
        reasoning_summary="The plan starts with alignment, then phased execution, quality validation, and launch readiness to reduce rework.",
    )


# ──────────────────────────────────────────────────────────────────────────────
# Agents
# ──────────────────────────────────────────────────────────────────────────────

class PlannerAgent:
    """
    The Planner Agent receives a user goal and decomposes it into 5-10
    structured, dependency-aware sub-tasks using an LLM with structured output.
    """

    def __init__(self, llm):
        self.llm = llm

    def run(self, goal: str, deadline: str, priority: str) -> PlannerOutput:
        if not self.llm:
            return build_mock_planner_output()

        system_prompt = """
You are the Planner Agent in a multi-agent planning system.

Generate a practical project plan with 5-10 tasks from the user goal.
Rules:
- Return valid JSON matching the provided schema.
- Use IDs like t1, t2, etc.
- Ensure dependency IDs refer only to task IDs defined in this plan.
- Estimated hours must be realistic positive numbers.
- Keep each task description actionable and specific.
- Add a concise reasoning_summary that explains your planning strategy.
""".strip()

        user_prompt = f"""
Goal: {goal}
Deadline: {deadline or 'Not provided'}
Priority: {priority}
""".strip()

        structured = self.llm.with_structured_output(PlannerOutput)
        return structured.invoke(
            [
                SystemMessage(content=system_prompt),
                HumanMessage(content=user_prompt),
            ]
        )


class ReviewerAgent:
    """
    The Reviewer Agent receives the Planner's output and critiques it:
    identifies missing tasks, unrealistic time estimates, unclear dependencies,
    then returns a revised plan plus a plain-language review summary.
    """

    def __init__(self, llm):
        self.llm = llm

    def run(self, goal: str, planner_output: PlannerOutput) -> ReviewerOutput:
        if not self.llm:
            improved_tasks = planner_output.tasks.copy()
            improved_tasks[-1] = PlannerTask(
                id=improved_tasks[-1].id,
                title="Final review, risk check, and launch prep",
                description="Run a risk review, validate dependencies, and finalize launch readiness with clear owners.",
                estimated_hours=4,
                priority="Medium",
                dependencies=improved_tasks[-1].dependencies,
            )
            return ReviewerOutput(
                critique="The original plan was solid but under-weighted launch risk management and final quality checks.",
                revised_tasks=improved_tasks,
                reasoning_summary="I strengthened the final phase to reduce execution risk and improve delivery confidence.",
            )

        system_prompt = """
You are the Reviewer Agent in a multi-agent planning system.

Review the Planner output and improve it.
Rules:
- Return valid JSON matching the provided schema.
- Identify missing tasks, unrealistic effort, and unclear dependency chains.
- Keep revised_tasks in the same schema and 5-10 count.
- critique should be plain language and useful to the end user.
- Include reasoning_summary that explains what you improved.
""".strip()

        user_prompt = (
            f"Goal: {goal}\n"
            f"Planner output:\n{planner_output.model_dump_json(indent=2)}"
        )

        structured = self.llm.with_structured_output(ReviewerOutput)
        return structured.invoke(
            [
                SystemMessage(content=system_prompt),
                HumanMessage(content=user_prompt),
            ]
        )


# ──────────────────────────────────────────────────────────────────────────────
# LLM Factory
# ──────────────────────────────────────────────────────────────────────────────

def get_llm():
    if os.environ.get("GROQ_API_KEY"):
        return ChatGroq(model="llama-3.1-8b-instant", temperature=0.3)
    if os.environ.get("OPENAI_API_KEY"):
        return ChatOpenAI(model="gpt-4o", temperature=0.3)
    if os.environ.get("GEMINI_API_KEY"):
        return ChatGoogleGenerativeAI(
            model="gemini-1.5-pro",
            temperature=0.3,
            google_api_key=os.environ.get("GEMINI_API_KEY"),
        )
    return None


# ──────────────────────────────────────────────────────────────────────────────
# Routes
# ──────────────────────────────────────────────────────────────────────────────

@app.get("/health")
def health_check():
    return {"status": "ok", "version": "2.0.0"}


@app.post("/generate-plan", response_model=GeneratePlanResponse)
async def generate_plan(req: GoalRequest):
    """
    Standard (non-streaming) plan generation. Runs Planner → Reviewer pipeline
    and returns the final reviewed plan.
    """
    llm = get_llm()
    planner = PlannerAgent(llm)
    reviewer = ReviewerAgent(llm)

    try:
        planner_result = planner.run(req.goal, req.deadline, req.priority)
        reviewer_result = reviewer.run(req.goal, planner_result)

        return GeneratePlanResponse(
            goal=req.goal,
            critique=reviewer_result.critique,
            tasks=reviewer_result.revised_tasks,
            reasoning={
                "planner": planner_result.reasoning_summary,
                "reviewer": reviewer_result.reasoning_summary,
            },
        )
    except Exception as exc:
        logger.exception("LLM pipeline failed. Falling back to mock plan.")
        return build_mock_plan(req.goal)


@app.post("/generate-plan-stream")
async def generate_plan_stream(req: GoalRequest):
    """
    SSE streaming endpoint that sends real-time agent stage events so the
    frontend can display an animated pipeline stepper with actual timing.

    Events sent:
      - stage: planner_start
      - stage: planner_done  (includes planner reasoning)
      - stage: reviewer_start
      - stage: reviewer_done (includes full result)
      - stage: error         (on failure, includes fallback plan)
    """

    async def event_stream():
        llm = get_llm()
        planner = PlannerAgent(llm)
        reviewer = ReviewerAgent(llm)

        # ── Planner phase ──
        yield f"data: {json.dumps({'stage': 'planner_start'})}\n\n"

        try:
            planner_result = await asyncio.to_thread(
                planner.run, req.goal, req.deadline, req.priority
            )
        except Exception as exc:
            logger.exception("Planner agent failed")
            fallback = build_mock_plan(req.goal)
            yield f"data: {json.dumps({'stage': 'error', 'result': fallback.model_dump()})}\n\n"
            return

        yield f"data: {json.dumps({'stage': 'planner_done', 'planner_reasoning': planner_result.reasoning_summary})}\n\n"

        # ── Reviewer phase ──
        yield f"data: {json.dumps({'stage': 'reviewer_start'})}\n\n"

        try:
            reviewer_result = await asyncio.to_thread(
                reviewer.run, req.goal, planner_result
            )
        except Exception as exc:
            logger.exception("Reviewer agent failed")
            fallback = build_mock_plan(req.goal)
            yield f"data: {json.dumps({'stage': 'error', 'result': fallback.model_dump()})}\n\n"
            return

        final = GeneratePlanResponse(
            goal=req.goal,
            critique=reviewer_result.critique,
            tasks=reviewer_result.revised_tasks,
            reasoning={
                "planner": planner_result.reasoning_summary,
                "reviewer": reviewer_result.reasoning_summary,
            },
        )

        yield f"data: {json.dumps({'stage': 'reviewer_done', 'result': final.model_dump()})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
