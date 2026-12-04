export function explainBrainIssue(message: string): string | undefined {
  if (/verification required|not eligible/i.test(message)) return 'Antigravity 需要验证账号';
  if (/credits balance is too low/i.test(message)) return 'Antigravity 额度用完了';
}
