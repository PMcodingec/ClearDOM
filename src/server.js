import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { publicUrl } from './egress.js';
import { scan } from './scanner.js';
import { registerPatches } from './patches.js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
const local = !url && !key && process.env.NODE_ENV !== 'production';
if (!local && (!url || !key)) throw new Error('Configura SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY.');

const app = express();
const active = new Set();
const registration = !local && process.env.PUBLIC_REGISTRATION !== 'false';
const allowed = new Set((process.env.AUDIT_ALLOWED_EMAILS ?? '').split(',')
  .map((email) => email.trim().toLowerCase()).filter(Boolean));
const appDir = fileURLToPath(new URL('../public/', import.meta.url));
const sdk = fileURLToPath(new URL('../node_modules/@supabase/supabase-js/dist/umd/supabase.js', import.meta.url));
app.disable('x-powered-by');
app.use(express.json({ limit: '4kb' }));
app.get('/healthz', (_request, response) => response.json({ ok: true, mode: local ? 'local' : 'supabase' }));
app.get('/api/config', (_request, response) => response.json({ url, key, local, registration }));
app.get('/vendor/supabase.js', (_request, response) => response.sendFile(sdk));
app.get('/auditoria', (_request, response) => response.sendFile('auditoria.html', { root: appDir }));
app.use(express.static(appDir));

async function authorize(request, response, next) {
  if (local) {
    request.auditAccess = { db: null, owner: 'local' };
    return next();
  }
  const token = request.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return response.status(401).json({ error: 'Inicia sesión para continuar.' });
  const db = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return response.status(401).json({ error: 'Tu sesión venció. Vuelve a iniciar sesión.' });
  if (!registration && allowed.size && !allowed.has(data.user.email?.toLowerCase())) {
    return response.status(403).json({ error: 'Esta cuenta no tiene acceso a la demo.' });
  }
  request.auditAccess = { db, owner: data.user.id };
  return next();
}

registerPatches(app, authorize);

app.post('/api/audits', authorize, async (request, response) => {
  const { target, sample, id } = request.body ?? {};
  let targetUrl;
  if (sample !== 'before' && sample !== 'fixed') {
    try {
      targetUrl = publicUrl(target);
    } catch {
      return response.status(400).json({ error: 'Ingresa una URL pública HTTP o HTTPS válida.' });
    }
  }

  const { db, owner } = request.auditAccess;
  if (active.has(owner) || active.size >= 2) {
    return response.status(429).json({ error: 'Hay un escaneo en curso. Intenta de nuevo en unos segundos.' });
  }

  const auditId = typeof id === 'string' && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ? id : randomUUID();
  const audit = { id: auditId, url: targetUrl?.href ?? (sample === 'fixed' ? 'Muestra corregida' : 'Muestra con fallos'), status: 'running' };
  active.add(owner);
  try {
    if (db) {
      const { error } = await db.from('accessibility_audits').insert(audit);
      if (error) return response.status(502).json({ error: 'No se pudo crear la auditoría en Supabase.' });
    }
    try {
      audit.report = await scan({ url: targetUrl, sample: targetUrl ? null : sample });
      audit.status = 'complete';
    } catch (error) {
      audit.status = 'error';
      audit.error = error.message.startsWith('La URL') || error.message.startsWith('El sitio') ||
        error.message.startsWith('El escaneo') || error.message.startsWith('La dirección')
        ? error.message : 'Chromium no pudo completar el escaneo. Comprueba la URL e inténtalo de nuevo.';
      console.warn('Audit failed:', error.message.split('\n')[0]);
    }
    const { status, report, error } = audit;
    if (db) {
      const update = await db.from('accessibility_audits').update({ status, report, error }).eq('id', auditId);
      if (update.error) {
        console.warn('Audit persistence failed:', update.error.code);
        return response.status(502).json({ error: 'El servidor no pudo guardar el resultado en Supabase.' });
      }
    }
    return response.json(audit);
  } finally {
    active.delete(owner);
  }
});

app.use((error, _request, response, _next) => {
  console.error('Request failed:', error.type ?? error.name);
  response.status(error.status === 400 ? 400 : 500).json({ error: 'No se pudo procesar la solicitud.' });
});

const host = local ? '127.0.0.1' : process.env.HOST ?? '127.0.0.1';
app.listen(Number(process.env.PORT ?? 3000), host, () => console.log(`ClearDOM disponible en ${host}:${process.env.PORT ?? 3000}`));
