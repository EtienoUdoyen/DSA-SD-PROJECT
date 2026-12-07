import { requireUser } from '../http/guards.js';
import { getClientIp } from '../lib/rateLimit.js';

export function registerAuthRoutes(router, { authService, loginLimiter }) {
  router.post('/api/auth/signup', async ({ body }) => ({
    status: 201,
    body: await authService.signup(body),
  }));

  router.post('/api/auth/login', async ({ request, body }) => {
    loginLimiter?.check(`login:${getClientIp(request)}`);
    return {
      status: 200,
      body: await authService.login(body),
    };
  });

  router.get('/api/auth/me', async ({ request }) => ({
    status: 200,
    body: {
      user: await authService.getCurrentUser(requireUser(request).id),
    },
  }));

  return router;
}
