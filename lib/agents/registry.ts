import 'server-only';
import { Agent, type Tool } from '@openai/agents';
import { AGENT_MODEL, getOpenAIClient } from '@/lib/ai/openai-client';
import { buildTaskInstructions } from '@/lib/ai/agent-instructions';
import { agentName } from '@/lib/ai/master-review';
import { SPECIALIST_IDS, type SpecialistId } from '@/lib/orchestration/types';
import type { AgentTaskContext } from './context';
import { computerActionTool } from './tools/computer';
import { fileStorageTool } from './tools/files';
import { generateImageTool } from './tools/image';
import { REPORT_RESULT, askMasterTool, reportResultTool, requestUserActionTool, sendUpdateTool } from './tools/interaction';

// Every specialist is a definition: its own instructions and extra tools on top of the shared ones.
// Adding an agent means adding an entry here (plus its role in lib/agent-roles.ts and its id in
// SPECIALIST_IDS); the runner, sandbox, interruptions and hand-off work the same for all of them.
//
// Shared tools:
//   all agents      report_result, ask_master, send_update
//   usesSandbox     computer_action, file_storage, request_user_action

export type AgentDefinition = {
  id: SpecialistId;
  /** Whether the agent works on the campaign's computer (E2B sandbox). */
  usesSandbox: boolean;
  /** Extra instructions, added after the shared task instructions. */
  instructions?: string;
  /** Tools only this agent has. */
  tools?: Tool<AgentTaskContext>[];
};

export const AGENT_DEFINITIONS: Record<SpecialistId, AgentDefinition> = {
  research: {
    id: 'research',
    usesSandbox: true,
    instructions: `# Researching on the computer
- Browse real sources with computer_action (search engines, competitors' public profiles and sites, industry pages). Prefer a few good sources over many shallow ones.
- Save notes and findings as markdown in /campaign/research (file_storage write) so teammates can build on them, and put the finished brief in /campaign/output.
- Cite the pages you used (URLs) in your result. Only state numbers you actually saw, and say where.`,
  },
  creator: {
    id: 'creator',
    usesSandbox: true,
    tools: [generateImageTool],
    instructions: `# Creating content
- Write the copy yourself. Use generate_image for visuals the task needs (one image per distinct visual; describe it in detail).
- Save finished copy to /campaign/output (file_storage write) and keep reference media in /campaign/assets.
- Return every image and file you made as artifacts in report_result, with the platform and intended use in metadata.`,
  },
  scheduler: { id: 'scheduler', usesSandbox: false },
  analytics: { id: 'analytics', usesSandbox: false },
};

export const definitionOf = (id: SpecialistId) => AGENT_DEFINITIONS[id];

const SANDBOX_TOOLS: Tool<AgentTaskContext>[] = [computerActionTool, fileStorageTool, requestUserActionTool];
const COMMON_TOOLS: Tool<AgentTaskContext>[] = [reportResultTool, askMasterTool, sendUpdateTool];

const registry = new Map<SpecialistId, Agent<AgentTaskContext>>();

/** The SDK agent for a specialist's tasks, built once per process. */
export function getTaskAgent(id: SpecialistId): Agent<AgentTaskContext> {
  let agent = registry.get(id);
  if (!agent) {
    getOpenAIClient(); // registers the shared client before the first run
    const def = definitionOf(id);
    agent = new Agent<AgentTaskContext>({
      name: agentName(id),
      instructions: (rc) =>
        [buildTaskInstructions(id, { ...rc.context, usesSandbox: def.usesSandbox }), def.instructions].filter(Boolean).join('\n\n'),
      tools: [...(def.usesSandbox ? SANDBOX_TOOLS : []), ...COMMON_TOOLS, ...(def.tools ?? [])],
      // Calling report_result ends the run: its result is the deliverable.
      toolUseBehavior: { stopAtToolNames: [REPORT_RESULT] },
      ...(AGENT_MODEL ? { model: AGENT_MODEL } : {}),
    });
    registry.set(id, agent);
  }
  return agent;
}

export const allAgentIds = () => [...SPECIALIST_IDS];
