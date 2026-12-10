import { parseFragment, serialize } from 'parse5';
import { aiConfigured, createPatch, embed, formats } from './ai.js';

const generating = new Set();
const patches = new Map();
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

function removeSensitiveControls(html) {
  if (!/<(?:script|iframe|object|embed)\b|\s(?:on\w+|value|[\w-]*(?:secret|token|password|nonce)[\w-]*)\s*=/i.test(html)) return html;
  const root = parseFragment(html);
  function clean(parent) {
    parent.childNodes = parent.childNodes.filter((node) => !['script', 'iframe', 'object', 'embed'].includes(node.tagName));
    for (const node of parent.childNodes) {
      if (node.attrs) {
        node.attrs = node.attrs.filter(({ name }) => !/^on/i.test(name) &&
          !(node.tagName === 'input' && name === 'value') &&
          !/(secret|token|password|nonce)/i.test(name));
      }
      if (node.childNodes) clean(node);
    }
  }
  clean(root);
  return serialize(root).trim();
}

export function registerPatches(app, authorize) {
  app.post('/api/audits/:auditId/patches', authorize, async (request, response) => {
    const { auditId } = request.params;
    const { ruleId, nodeIndex, format } = request.body ?? {};
    if (!UUID.test(auditId) || typeof ruleId !== 'string' || !/^[\w-]{1,80}$/.test(ruleId) ||
        !Number.isInteger(nodeIndex) || nodeIndex < 0 || nodeIndex > 4 || !Object.hasOwn(formats, format)) {
      return response.status(400).json({ error: 'Elige un elemento y un formato válidos.' });
    }

    const { db, owner } = request.auditAccess;
    if (!db || !aiConfigured()) return response.status(503).json({ error: 'Configura Supabase y la clave de IA para generar parches.' });
    const { data, error } = await db.from('accessibility_audits')
      .select('report').eq('id', auditId).eq('status', 'complete').maybeSingle();
    if (error) return response.status(502).json({ error: 'Supabase no pudo abrir el informe. Reintenta.' });
    const finding = data?.report?.findings?.find(({ id }) => id === ruleId);
    const node = finding?.nodes?.[nodeIndex];
    if (!node?.html) return response.status(404).json({ error: 'El hallazgo no está disponible en tus auditorías.' });
    const criteria = Array.isArray(finding.wcag) ? finding.wcag.filter((id) => /^\d\.\d\.\d{1,2}$/.test(id)) : [];
    if (!criteria.length) return response.json({ status: 'empty', message: 'Axe no vinculó este hallazgo con un criterio WCAG. Revisa la guía de la regla.' });

    const cacheKey = `${owner}:${auditId}:${ruleId}:${nodeIndex}:${format}`;
    if (patches.has(cacheKey)) return response.json(patches.get(cacheKey));
    if (generating.has(owner) || generating.size >= 2) {
      return response.status(429).json({ error: 'Ya hay un parche en preparación. Espera a que termine y reintenta.' });
    }
    generating.add(owner);
    try {
      const [query] = await embed([`${finding.title}\n${node.failure ?? ''}`.slice(0, 1300)]);
      const { data: guides, error } = await db.rpc('match_wcag_guidance', { query_embedding: query, criteria });
      if (error) throw new Error(`Error en pgvector: ${error.code}`);
      if (!guides?.length) return response.json({ status: 'empty', message: 'El corpus WCAG 2.2 A/AA no contiene una guía para este hallazgo.' });
      const citations = guides.map(({ guidance, ...citation }) => citation);
      const html = removeSensitiveControls(node.html);
      if (!html) return response.json({ status: 'empty', message: 'El elemento requiere revisión manual antes de proponer un cambio.', citations });
      const suggestion = await createPatch({ finding, node: { ...node, html }, format, guidance: guides });
      const result = { ...suggestion, citations, status: suggestion.patch ? 'ready' : 'review' };
      if (patches.size >= 100) patches.delete(patches.keys().next().value);
      patches.set(cacheKey, result);
      return response.json(result);
    } catch (error) {
      console.warn('Patch generation failed:', error.message);
      const detail = error.providerStatus === 429
        ? 'El proveedor de IA alcanzó su cuota o límite de solicitudes. Revisa el saldo o reintenta.'
        : 'No se pudo generar el parche. Reintenta en unos segundos.';
      return response.status(502).json({ error: detail });
    } finally {
      generating.delete(owner);
    }
  });
}
