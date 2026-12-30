import type { FastifyInstance } from 'fastify';

/** Default cap for JSON-bearing mutation routes; routes with larger documented payloads must opt in explicitly. */
export const DEFAULT_MUTATION_BODY_LIMIT = 64 * 1024;
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH']);

export function applyMutationBodyLimits(app: FastifyInstance): void {
  app.addHook('onRoute', (routeOptions) => {
    const methods = Array.isArray(routeOptions.method) ? routeOptions.method : [routeOptions.method];
    if (methods.some((method) => MUTATION_METHODS.has(method)) && routeOptions.bodyLimit === undefined) {
      routeOptions.bodyLimit = DEFAULT_MUTATION_BODY_LIMIT;
    }
  });
}
