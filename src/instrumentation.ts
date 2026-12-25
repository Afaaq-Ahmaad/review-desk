/** Next calls this once, before the server takes requests. */
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') return;
  const { startTracing } = await import('./server/tracing');
  startTracing();
}
