import { describe, expect, it } from 'vitest';
import { inboxDraftStatusForProposal, inboxDraftStatusForProposals } from '../../supabase/functions/_shared/whatsapp-proposal-state';

describe('WhatsApp proposal recovery state', () => {
  it('keeps only genuinely pending proposals in the review queue', () => {
    expect(inboxDraftStatusForProposal('pending')).toBe('pending_approval');
    expect(inboxDraftStatusForProposal(null)).toBe('pending_approval');
    expect(inboxDraftStatusForProposals(['pending', 'executed'])).toBe('pending_approval');
    expect(inboxDraftStatusForProposals([])).toBe('pending_approval');
  });
  it('does not resurrect rejected, expired, or failed proposals', () => {
    for (const status of ['rejected', 'expired', 'failed']) {
      expect(inboxDraftStatusForProposal(status)).toBe('rejected');
    }
    expect(inboxDraftStatusForProposals(['rejected', 'failed'])).toBe('rejected');
  });
  it('does not re-offer proposals already claimed or executed', () => {
    for (const status of ['executing', 'executed', 'unknown']) {
      expect(inboxDraftStatusForProposal(status)).toBe('approved');
    }
    expect(inboxDraftStatusForProposals(['rejected', 'executed'])).toBe('approved');
  });
});
