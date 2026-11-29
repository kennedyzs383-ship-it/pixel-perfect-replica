export type InboxDraftStatus = 'pending_approval' | 'approved' | 'rejected';

/** Map the durable MCP ledger states to the inbox's three-state review marker. */
export function inboxDraftStatusForProposals(statuses: Array<string | null | undefined>): InboxDraftStatus {
  if (statuses.length === 0 || statuses.some(status => !status || status === 'pending')) {
    return 'pending_approval';
  }
  if (statuses.every(status => status === 'rejected' || status === 'expired' || status === 'failed')) {
    return 'rejected';
  }
  // Mixed terminal states, or any proposal already claimed/executed, are not
  // eligible for another approval pass. Individual proposal states remain visible.
  return 'approved';
}

/** Backwards-compatible single-proposal mapping. */
export function inboxDraftStatusForProposal(status: string | null | undefined): InboxDraftStatus {
  return inboxDraftStatusForProposals([status]);
}
