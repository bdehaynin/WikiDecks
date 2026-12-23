import { after } from 'next/server';

/**
 * Run a side task (push, email) once the response is out, so a slow delivery
 * service never slows a player's action. Outside a request (scripts, unit
 * tests) the task runs right away. A failure is logged, never thrown.
 */
export async function afterResponse(label: string, task: () => Promise<unknown>): Promise<void> {
  const run = async () => {
    try {
      await task();
    } catch (error) {
      console.error(`[${label}] failed:`, error);
    }
  };
  try {
    after(run);
  } catch {
    await run();
  }
}
