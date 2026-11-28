import { z } from 'zod';

const publicEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: z.url({ protocol: /^https?$/ }),
  /** Show the demo login (the demo shop must exist: `pnpm demo:seed`). */
  NEXT_PUBLIC_DEMO_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Source code link on the landing page. */
  NEXT_PUBLIC_REPO_URL: z
    .url({ protocol: /^https$/ })
    .default('https://github.com/Moulin-Talukder/dokanflow'),
});

/** An empty variable (e.g. `NAME=` in .env) counts as unset, so its default applies. */
const unset = (value: string | undefined) => (value === '' ? undefined : value);

// NEXT_PUBLIC_* values are inlined at build time, so each one must be referenced
// as a literal `process.env.NAME` expression. A missing value fails the build.
export const publicEnv = publicEnvSchema.parse({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_DEMO_ENABLED: unset(process.env.NEXT_PUBLIC_DEMO_ENABLED),
  NEXT_PUBLIC_REPO_URL: unset(process.env.NEXT_PUBLIC_REPO_URL),
});
