import { z } from 'zod';
import { readMongoTarget } from './mongoTarget.js';

function isHttpOrigin(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}

const environment = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  BIND_HOST: z.enum(['127.0.0.1', '0.0.0.0']).default('127.0.0.1'),
  MONGO_URI: z.string(),
  JWT_SECRET: z.string().trim().min(32),
  AI_INTERNAL_KEY: z.string().trim().min(32),
  AI_URL: z.string().default('http://127.0.0.1:8000').refine(isHttpOrigin),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://127.0.0.1:5173')
    .transform((s) => s.split(',').map((item) => item.trim()))
    .pipe(z.array(z.string().refine(isHttpOrigin)).min(1)),
});

export function readConfig(env = process.env) {
  const parsed = environment.safeParse(env);
  if (!parsed.success) {
    // Expose field names locally, never the input or its value (which may be a credential).
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path[0]))];
    throw new Error(`Invalid environment fields: ${fields.join(', ')}`);
  }
  const v = parsed.data;
  const mongoTarget = readMongoTarget(env);
  if (v.NODE_ENV === 'production') {
    const unsafe = [];
    if (mongoTarget.local) unsafe.push('MONGO_URI');
    if (v.CORS_ORIGINS.some((origin) => !origin.startsWith('https://')))
      unsafe.push('CORS_ORIGINS');
    if (v.JWT_SECRET === v.AI_INTERNAL_KEY) unsafe.push('AI_INTERNAL_KEY');
    if (env.ENABLE_DEMO_SEED === 'true') unsafe.push('ENABLE_DEMO_SEED');
    if (
      !v.AI_URL.startsWith('https://') &&
      !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(v.AI_URL).hostname)
    )
      unsafe.push('AI_URL');
    if (unsafe.length) throw new Error('Invalid environment fields: ' + unsafe.join(', '));
  }
  return Object.freeze({
    nodeEnv: v.NODE_ENV,
    port: v.PORT,
    bindHost: v.BIND_HOST,
    mongoUri: v.MONGO_URI, // retained for callers that inject a named local fixture URI
    mongoTarget,
    jwtSecret: v.JWT_SECRET,
    aiInternalKey: v.AI_INTERNAL_KEY,
    aiUrl: v.AI_URL,
    corsOrigins: Object.freeze(v.CORS_ORIGINS),
  });
}
