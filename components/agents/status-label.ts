import type { AgentStatus } from '@/lib/orchestration/types';

// Short labels and dot colors for an agent's live status, shared by the roster and the office.

/** A roster/office label for an agent's live status. */
export function statusLabel(status: Pick<AgentStatus, 'status'> | null): { text: string; dot: string } {
  switch (status?.status) {
    case 'running':
      return { text: 'Working', dot: 'animate-pulse bg-[#2F6FDB]' };
    case 'queued':
      return { text: 'Starting', dot: 'bg-[#2F6FDB]' };
    case 'waiting_for_user':
    case 'needs_input':
      return { text: 'Needs you', dot: 'animate-pulse bg-[#E89B00]' };
    case 'failed':
    case 'expired':
      return { text: status.status === 'failed' ? 'Failed' : 'Expired', dot: 'bg-[#B42318]' };
    case 'pending':
      return { text: 'Scheduled', dot: 'bg-[#7C3AED]' };
    case 'done':
      return { text: 'Done', dot: 'bg-[#1FA97A]' };
    default:
      return { text: 'Idle', dot: 'bg-[#20212A]/25' };
  }
}
