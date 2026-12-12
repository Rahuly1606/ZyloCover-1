import axios from 'axios';
import { z } from 'zod';

const ready = z.object({
  success: z.literal(true),
  data: z.object({ status: z.literal('ready') }),
});
export async function readReadiness(signal?: AbortSignal) {
  const { data } = await axios.get<unknown>('/api/v1/health', {
    timeout: 5000,
    signal,
  });
  return ready.parse(data).data;
}
