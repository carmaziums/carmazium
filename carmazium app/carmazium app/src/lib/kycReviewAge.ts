/** Matches the website queue's 48-hour review target, without inventing missing dates. */
export function kycReviewAge(submittedAt: unknown, status: unknown, now = Date.now()) {
  const submitted = typeof submittedAt === 'string' ? Date.parse(submittedAt) : NaN;
  if (!Number.isFinite(submitted) || !Number.isFinite(now)) {
    return { overdue: false, label: 'Submission time unavailable' };
  }
  const hours = Math.max(0, Math.floor((now - submitted) / 3_600_000));
  const overdue = status === 'PENDING' && hours >= 48;
  const age = hours < 48 ? `${hours} hours since submission` : `${Math.floor(hours / 24)} days since submission`;
  return { overdue, label: age + (overdue ? ' — overdue for review (48-hour target)' : '') };
}
