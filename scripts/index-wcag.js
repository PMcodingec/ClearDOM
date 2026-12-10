import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { embed } from '../src/ai.js';

const source = 'https://www.w3.org/TR/2024/REC-WCAG22-20241212/';
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('Configura el acceso de Supabase para la ingesta.');

const file = process.argv[2];
const html = file ? await readFile(file, 'utf8') : await fetch(source, { signal: AbortSignal.timeout(30000) }).then((response) => {
  if (!response.ok) throw new Error(`W3C respondió HTTP ${response.status}.`);
  return response.text();
});

const browser = await chromium.launch({ channel: process.env.CHROMIUM_CHANNEL || undefined, chromiumSandbox: true });
let criteria;
try {
  const page = await browser.newPage();
  criteria = await page.evaluate(({ html, source }) => {
    const document = new DOMParser().parseFromString(html, 'text/html');
    const compact = (text) => text.replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('section[id]')].flatMap((section) => {
      const heading = section.querySelector(':scope > .header-wrapper > h4');
      const number = heading?.querySelector('.secno');
      const criterion = number?.textContent.match(/\b\d+\.\d+\.\d+\b/)?.[0];
      const level = section.querySelector(':scope > .conformance-level')?.textContent.match(/\bLevel (AA|A)\b/)?.[1];
      if (!criterion || !level) return [];
      number.remove();
      const understanding = section.querySelector(':scope > .doclinks a[href*="/Understanding/"]')?.getAttribute('href');
      const guidance = [...section.children]
        .filter((child) => ['P', 'DL', 'UL', 'OL'].includes(child.tagName) && !child.classList.contains('conformance-level'))
        .map((child) => compact(child.textContent)).join('\n').slice(0, 1800);
      return [{
        criterion,
        title: compact(heading.textContent),
        level,
        guidance,
        source_url: `${source}#${section.id}`,
        understanding_url: understanding ?? null,
      }];
    });
  }, { html, source });
} finally {
  await browser.close();
}

if (criteria.length !== 55 || criteria.some(({ guidance }) => !guidance)) {
  throw new Error(`Se esperaban 55 criterios A/AA válidos de WCAG 2.2. Encontrados: ${criteria.length}.`);
}

const vectors = await embed(criteria.map((row) => `${row.title}\n${row.guidance}`));
const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { error } = await client.from('wcag_guidance').upsert(criteria.map((row, index) => ({
  ...row, embedding: vectors[index],
})));
if (error) throw error;
console.log(`WCAG 2.2: ${criteria.length} criterios A/AA indexados en pgvector.`);
