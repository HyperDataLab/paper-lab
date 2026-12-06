/**
 * Data scope of the worker requests (ADR 0008).
 *
 * PaperLab sends the selected ResearchHub project id. Worker integrations can also access the lab's global
 * store by omitting both the project header and query parameter. LAB_SCOPE represents that scope in clients.
 */
export const LAB_SCOPE = 'lab';

/** True for the lab scope (the sentinel, or no project at all). */
export const isLabScope = (projectId: string | null | undefined) => !projectId || projectId === LAB_SCOPE;

/** The `X-Project-Id` header for a project scope; nothing for the lab scope. */
export function projectHeader(projectId: string | null | undefined): Record<string, string> {
  return isLabScope(projectId) ? {} : { 'X-Project-Id': projectId as string };
}
