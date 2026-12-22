/**
 * The first lines of every operator CLI's usage (NEWS-328). `docker exec` starts
 * in /app/mvp/server, where `--prefix mvp/server` finds no package.json, so the
 * container form passes `-w /app`.
 */
export function usageHeader(script: string): string[] {
  const command = `npm run ${script} --prefix mvp/server -- <command>`;
  return [`Usage: ${command}`, `In the container: docker exec -w /app <container> ${command}`];
}
