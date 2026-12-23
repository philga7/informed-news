/**
 * An operator CLI command as it is run from the repo root, and in the container
 * (NEWS-328). `docker exec` starts in /app/mvp/server, where `--prefix mvp/server`
 * finds no package.json, so the container form passes `-w /app`.
 */
export function operatorCommand(script: string, args: string): { repo: string; container: string } {
  const repo = `npm run ${script} --prefix mvp/server -- ${args}`;
  return { repo, container: `docker exec -w /app <container> ${repo}` };
}

/** The first lines of every operator CLI's usage. */
export function usageHeader(script: string): string[] {
  const { repo, container } = operatorCommand(script, '<command>');
  return [`Usage: ${repo}`, `In the container: ${container}`];
}
