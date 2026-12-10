import { chromium } from 'playwright';
import axe from 'axe-core';
import { assertPublic, startEgressProxy } from './egress.js';

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const impactOrder = ['critical', 'serious', 'moderate', 'minor'];
export function fixture(corrected) {
  const button = corrected ? '<button id="open-menu" type="button">Abrir menú</button>' : '<button id="open-menu" type="button"><span aria-hidden="true">+</span></button>';
  const label = corrected ? '<label for="email">Correo</label>' : '';
  const alt = corrected ? ' alt=""' : '';
  return `<!doctype html><html lang="es"><meta charset="utf-8"><title>Portafolio de muestra</title>
  <main><h1>Portafolio de muestra</h1><p>Explora los proyectos del estudio.</p>
  ${button}<p><img class="decorative-divider" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"${alt}></p>
  <form>${label}<input id="email" type="email"><button>Suscribirme</button></form></main></html>`;
}

export async function scan({ url, sample }) {
  if (url) await assertPublic(url);
  const proxy = await startEgressProxy();
  let browser;
  let timer;
  try {
    browser = await chromium.launch({
      timeout: 10000,
      chromiumSandbox: true,
      channel: process.env.CHROMIUM_CHANNEL || undefined,
      proxy: { server: proxy.url, bypass: '<-loopback>' },
      args: ['--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
    const context = await browser.newContext({
      serviceWorkers: 'block',
      bypassCSP: true,
      acceptDownloads: false,
      viewport: { width: 1366, height: 900 },
    });
    const operation = async () => {
      await context.routeWebSocket('**/*', (socket) => socket.close());
      const page = await context.newPage();
      if (sample) {
        // Run exactly the same axe engine for the built-in demo.
        await page.setContent(fixture(sample === 'fixed'));
      } else {
        const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 14000 });
        if (!response?.ok()) throw new Error(`El sitio respondió con HTTP ${response?.status() ?? 'desconocido'}.`);
        if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers()['content-type'] ?? '')) {
          throw new Error('La dirección debe abrir una página HTML.');
        }
        await page.waitForLoadState('networkidle', { timeout: 1800 }).catch(() => {});
      }
      // Install before site JavaScript when navigating to a public URL.
      if (sample) await page.addScriptTag({ content: axe.source });
      const result = await page.evaluate((runTags) => window.axe.run({
        runOnly: { type: 'tag', values: runTags },
        resultTypes: ['violations', 'incomplete'],
      }), tags);
      const findings = result.violations.map((rule) => ({
        id: rule.id,
        title: rule.help,
        impact: rule.impact,
        count: rule.nodes.length,
        wcag: rule.tags.filter((tag) => /^wcag\d{3,4}$/.test(tag))
          .map((tag) => `${tag[4]}.${tag[5]}.${tag.slice(6)}`),
        reference: rule.helpUrl,
        nodes: rule.nodes.slice(0, 5).map((node) => ({
          selector: node.target.flat().join(' → ').slice(0, 500),
          html: node.html.slice(0, 1800),
          failure: node.failureSummary?.slice(0, 900),
        })),
      })).sort((a, b) => impactOrder.indexOf(a.impact) - impactOrder.indexOf(b.impact));
      return {
        finalUrl: sample ? null : page.url(),
        axeVersion: result.testEngine.version,
        manualChecks: result.incomplete.length,
        findings,
      };
    };
    if (!sample) await context.addInitScript({ content: axe.source });
    return await Promise.race([
      operation(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('El escaneo superó los 25 segundos.')), 25000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    proxy.close();
    await browser?.close();
  }
}
