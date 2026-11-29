export type InboxDraftStatus = 'pending_approval' | 'approved' | 'rejected';

/** Map the durable MCP ledger state to the inbox's three-state review marker.
 * Terminal proposals must never reappear as awaiting approval after a worker retry.
 */
export function inboxDraftStatusForProposal(status: string | null | undefined): InboxDraftStatus {
  if (!status || status === 'pending') return 'pending_approval';
  if (status === 'rejected' || status === 'expired' || status === 'failed') return 'rejected';
  // executing/executed are already claimed by the approval flow; keep them hidden
  // from the pending review queue rather than allowing a second approval attempt.
  return 'approved';
}
