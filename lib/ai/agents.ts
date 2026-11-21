import 'server-only';
import { specialistModel, withModel } from './models';
import { withUserAI } from '@/lib/integrations/ai-keys';
import { Agent, assistant, run, user, type AgentInputItem } from '@openai/agents';
import { initAgentsSdk } from './openai-client';
import { AGENT_IDS, buildInstructions, type AgentId, type AgentRunContext } from './agent-instructions';

// The Poppit AI team as OpenAI Agents SDK agents: one Agent per role, built once and reused for
// every request. Instructions are a function of the run context, so each user's settings and
// campaign shape the reply without creating new Agent objects.

const AGENT_NAMES: Record<AgentId, string> = {
  research: 'Research Agent',
  creator: 'Creator Agent',
  scheduler: 'Scheduler Agent',
  analytics: 'Analytics Agent',
  video: 'Video Editor',
};

let registry: Map<AgentId, Agent<AgentRunContext>> | null = null;

function getAgent(id: AgentId): Agent<AgentRunContext> {
  if (!registry) {
    initAgentsSdk();
    registry = new Map(
      AGENT_IDS.map((agentId) => [
        agentId,
        new Agent<AgentRunContext>({
          name: AGENT_NAMES[agentId],
          instructions: (runContext) => buildInstructions(agentId, runContext.context),
          ...withModel(specialistModel()),
        }),
      ]),
    );
  }
  return registry.get(id)!;
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

/**
 * Streams one reply from an agent, given the conversation so far (ending with the user's latest
 * message). Returns a stream of text chunks.
 */
export async function streamAgentReply(
  id: AgentId,
  history: ChatTurn[],
  context: AgentRunContext,
  signal?: AbortSignal,
  uid?: string,
): Promise<ReadableStream<string>> {
  const input: AgentInputItem[] = history.map((turn) => (turn.role === 'user' ? user(turn.content) : assistant(turn.content)));
  // The user's own keys answer the message.
  const result = await withUserAI(uid, () =>
    run(getAgent(id), input, {
      stream: true,
      context,
      signal,
      // These agents have no tools, so one model call answers the message.
      maxTurns: 1,
    }),
  );
  // The SDK types this as Node's stream/web ReadableStream; at runtime it is the same web stream.
  return result.toTextStream() as unknown as ReadableStream<string>;
}
