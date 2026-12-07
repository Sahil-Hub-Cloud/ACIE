export interface EnvValidationResult {
  ok: boolean;
  mode: 'production' | 'development' | 'test';
  missingRequired: string[];
  warnings: string[];
}

function hasAny(names: string[]): boolean {
  return names.some((name) => {
    const val = process.env[name];
    return typeof val === 'string' && val.trim().length > 0;
  });
}

/**
 * Validates critical runtime environment variables without exposing secret values.
 */
export function validateEnv(): EnvValidationResult {
  const nodeEnv = process.env.NODE_ENV;
  const mode: EnvValidationResult['mode'] =
    nodeEnv === 'production' ? 'production' : nodeEnv === 'test' ? 'test' : 'development';

  const missingRequired: string[] = [];
  const warnings: string[] = [];

  if (!hasAny(['GITHUB_APP_ID', 'APP_ID'])) {
    missingRequired.push('GITHUB_APP_ID');
  }
  if (!hasAny(['GITHUB_APP_PRIVATE_KEY'])) {
    missingRequired.push('GITHUB_APP_PRIVATE_KEY');
  }
  if (!hasAny(['GITHUB_CLIENT_ID', 'NEXT_PUBLIC_GITHUB_CLIENT_ID'])) {
    missingRequired.push('GITHUB_CLIENT_ID');
  }
  if (!hasAny(['GITHUB_CLIENT_SECRET'])) {
    missingRequired.push('GITHUB_CLIENT_SECRET');
  }
  if (!hasAny(['GITHUB_WEBHOOK_SECRET'])) {
    missingRequired.push('GITHUB_WEBHOOK_SECRET');
  }
  if (!hasAny(['JWT_SECRET'])) {
    missingRequired.push('JWT_SECRET');
  }

  if (mode === 'production') {
    if (!hasAny(['TURSO_DATABASE_URL'])) {
      missingRequired.push('TURSO_DATABASE_URL');
    }
    if (!hasAny(['TURSO_AUTH_TOKEN'])) {
      missingRequired.push('TURSO_AUTH_TOKEN');
    }
  } else {
    if (!hasAny(['TURSO_DATABASE_URL'])) {
      warnings.push('TURSO_DATABASE_URL not set; using local SQLite or in-memory fallback.');
    }
  }

  if (!hasAny(['NEXT_PUBLIC_APP_URL'])) {
    warnings.push('NEXT_PUBLIC_APP_URL not set; OAuth callbacks will use request origin.');
  }
  if (!hasAny(['STRIPE_SECRET_KEY', 'RAZORPAY_KEY_ID', 'GITHUB_MARKETPLACE_WEBHOOK_SECRET'])) {
    warnings.push('No billing provider configured (Stripe, Razorpay, or GitHub Marketplace).');
  }

  return {
    ok: missingRequired.length === 0,
    mode,
    missingRequired,
    warnings,
  };
}
