// État du service : GET /api/health
import { route } from './_lib/http.js';
import { q } from './_lib/db.js';

export default route({
  'GET ': async () => {
    const t = Date.now();
    await q('SELECT 1 FROM users LIMIT 1');
    return { ok: true, base_ms: Date.now() - t };
  },
});
