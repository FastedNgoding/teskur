export interface SecretFinding {
  key: string;
  reason: string;
}

export interface SecretGuardReport {
  safe: boolean;
  findings: SecretFinding[];
}

const SENSITIVE_KEY_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /(secret|password|passwd|pwd)/i, reason: 'Key name suggests a password or secret' },
  { pattern: /(token|jwt|session|cookie)/i, reason: 'Key name suggests an auth token or session secret' },
  { pattern: /(api[-_]?key|private[-_]?key|access[-_]?key|auth[-_]?key)/i, reason: 'Key name suggests an API or private key' },
  { pattern: /(credential|client[-_]?secret)/i, reason: 'Key name suggests a credential' },
];

const SENSITIVE_VALUE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /^sk_(live|test)_[A-Za-z0-9]{12,}/, reason: 'Value looks like a Stripe secret key' },
  { pattern: /^gh[pousr]_[A-Za-z0-9]{20,}/, reason: 'Value looks like a GitHub token' },
  { pattern: /^xox[baprs]-[A-Za-z0-9-]{10,}/, reason: 'Value looks like a Slack token' },
  { pattern: /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, reason: 'Value looks like a JWT token' },
  { pattern: /^Bearer\s+[A-Za-z0-9._-]{16,}/i, reason: 'Value contains a hardcoded Bearer token' },
  { pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, reason: 'Value contains a private key block' },
];

export function isSensitiveKeyName(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some((rule) => rule.pattern.test(key));
}

export function checkSharedEnvironmentSecrets(
  variables: Record<string, string>,
): SecretGuardReport {
  const findings: SecretFinding[] = [];

  for (const [key, rawValue] of Object.entries(variables)) {
    const value = String(rawValue ?? '').trim();
    // Empty placeholders or {{VAR}} references are safe in shared files
    if (!value || /^\{\{[^}]+\}\}$/.test(value)) {
      continue;
    }

    for (const rule of SENSITIVE_KEY_PATTERNS) {
      if (rule.pattern.test(key)) {
        findings.push({ key, reason: rule.reason });
        break;
      }
    }

    for (const rule of SENSITIVE_VALUE_PATTERNS) {
      if (rule.pattern.test(value)) {
        if (!findings.some((f) => f.key === key)) {
          findings.push({ key, reason: rule.reason });
        }
        break;
      }
    }
  }

  return {
    safe: findings.length === 0,
    findings,
  };
}

export function maskSecretValue(value: string): string {
  if (!value) return '';
  if (value.length <= 6) return '••••••';
  return `${value.slice(0, 3)}••••${value.slice(-2)}`;
}
