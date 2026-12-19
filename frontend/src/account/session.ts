import { useQuery, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, ApiProblem } from '../api';

export const cities = ['Mumbai', 'Delhi', 'Bengaluru', 'Chennai'] as const;
export const occupations = ['delivery', 'courier', 'other'] as const;
export const occupationText = {
  delivery: 'Food delivery',
  courier: 'Courier',
  other: 'Other location-based work',
} as const;
export const profileSchema = z.strictObject({
  city: z.string().trim().min(1, 'Choose your working city.').max(160),
  occupation: z.enum(occupations, { error: 'Choose an occupation.' }),
  platform: z
    .string()
    .trim()
    .min(1, 'Enter a platform name.')
    .max(80, 'Use at most 80 characters.'),
});
export type Profile = z.infer<typeof profileSchema>;
const publicUserSchema = z.object({
  id: z.string().min(1),
  displayName: z.string(),
  email: z.string(),
  role: z.enum(['worker', 'admin']),
  disabled: z.boolean(),
  profile: profileSchema.nullable(),
});
export type User = z.infer<typeof publicUserSchema>;
export const sessionKey = ['session', 'me'] as const;
export const landingFor = (u: User) =>
  u.role === 'admin' ? '/admin' : u.profile ? '/worker' : '/worker/profile';
export function readUser(raw: unknown): User {
  const parsed = publicUserSchema.safeParse(raw);
  if (!parsed.success)
    throw new ApiProblem(
      0,
      'INVALID_ACCOUNT',
      'The service could not confirm your account details. Try signing in again.',
    );
  return parsed.data;
}
export function useSession() {
  return useQuery<User | null>({
    queryKey: sessionKey,
    queryFn: async ({ signal }) => {
      try {
        return readUser(await api('/me', { signal }));
      } catch (e) {
        if (e instanceof ApiProblem && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 12_000,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}
/** Drop all data before changing principals, even when the next login is the same user. */
export async function switchSession(q: QueryClient, user: User | null) {
  await q.cancelQueries();
  q.clear();
  q.setQueryData(sessionKey, user);
}
