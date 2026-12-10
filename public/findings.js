const impacts = { critical: 'Crítico', serious: 'Grave', moderate: 'Moderado', minor: 'Leve' };
const titles = {
  'button-name': 'Botón sin nombre accesible',
  'image-alt': 'Imagen sin texto alternativo',
  label: 'Campo sin etiqueta accesible',
  'link-name': 'Enlace sin nombre accesible',
  'html-has-lang': 'Idioma del documento sin declarar',
  'document-title': 'Documento sin título',
  'color-contrast': 'Contraste insuficiente',
};

export function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text ?? '';
  if (className) node.className = className;
  return node;
}

function codeBlock(label, code) {
  const box = element('div', '', 'code-block');
  box.append(element('p', label, 'code-label'));
  const pre = element('pre');
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', label);
  pre.append(element('code', code));
  box.append(pre);
  return box;
}

function link(label, href) {
  const anchor = element('a', label);
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function choices(label, options) {
  const field = element('label', '', 'patch-field');
  const select = element('select');
  select.id = `patch-${crypto.randomUUID()}`;
  field.htmlFor = select.id;
  field.append(element('span', label), select);
  for (const [value, text] of options) {
    const option = element('option', text);
    option.value = value;
    select.append(option);
  }
  return { field, select };
}

function copyButton(code, feedback) {
  const button = element('button', 'Copiar parche', 'quiet copy');
  button.type = 'button';
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      feedback.textContent = 'Parche copiado.';
    } catch {
      feedback.textContent = 'Selecciona el código y cópialo manualmente.';
    }
  });
  return button;
}

function citations(entries = []) {
  const list = element('ul', '', 'source-list');
  for (const source of entries) {
    if (!source.source_url.startsWith('https://www.w3.org/TR/2024/REC-WCAG22-20241212/#')) continue;
    const item = element('li');
    item.append(link(`WCAG ${source.criterion} (${source.level}) · ${source.title}`, source.source_url));
    if (source.understanding_url?.startsWith('https://www.w3.org/WAI/WCAG22/Understanding/')) {
      item.append(link('Guía W3C', source.understanding_url));
    }
    list.append(item);
  }
  return list;
}

function patchPanel(finding, auditId, fetchPatch) {
  const panel = element('section', '', 'patch-panel');
  panel.setAttribute('aria-label', 'Parche de accesibilidad');
  const controls = element('div', '', 'patch-controls');
  const nodes = choices('Elemento', finding.nodes.map((node, index) => [index, `Elemento ${index + 1} de ${finding.nodes.length}`]));
  const format = choices('Formato del parche', [['html', 'HTML'], ['react', 'React (JSX)'], ['tailwind', 'Tailwind CSS']]);
  nodes.field.hidden = finding.nodes.length <= 1;
  const evidence = element('div', '', 'finding-evidence');
  const submit = element('button', 'Generar parche con IA', 'primary');
  submit.type = 'button';
  controls.append(nodes.field, format.field, submit);
  const status = element('p', '', 'patch-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const output = element('div', '', 'patch-output');
  let busy = false;

  function showEvidence() {
    const node = finding.nodes[Number(nodes.select.value)];
    evidence.replaceChildren(element('code', node.selector, 'selector'), codeBlock('HTML detectado', node.html));
  }

  function reset() {
    showEvidence();
    output.replaceChildren();
    status.textContent = 'Genera una propuesta para este elemento.';
    status.dataset.state = 'idle';
    submit.textContent = 'Generar parche con IA';
  }

  nodes.select.addEventListener('change', reset);
  format.select.addEventListener('change', reset);
  submit.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    submit.setAttribute('aria-disabled', 'true');
    [nodes.select, format.select].forEach((select) => { select.disabled = true; });
    status.textContent = 'Buscando en WCAG y preparando la corrección…';
    status.dataset.state = 'loading';
    output.setAttribute('aria-busy', 'true');
    const skeleton = element('div', '', 'patch-skeleton');
    skeleton.setAttribute('aria-hidden', 'true');
    output.replaceChildren(skeleton);
    try {
      const data = await fetchPatch(auditId, { ruleId: finding.id, nodeIndex: Number(nodes.select.value), format: format.select.value });
      output.replaceChildren();
      if (data.status === 'empty') {
        status.textContent = data.message;
        status.dataset.state = 'idle';
      } else {
        status.textContent = data.status === 'ready' ? 'Parche listo para revisar.' : 'Este elemento requiere contexto adicional.';
        status.dataset.state = data.status === 'ready' ? 'success' : 'idle';
        output.append(element('p', data.explanation));
        if (data.patch) {
          const feedback = element('p', '', 'copy-feedback');
          feedback.setAttribute('aria-live', 'polite');
          const actions = element('div', '', 'copy-row');
          actions.append(copyButton(data.patch, feedback), feedback);
          output.append(codeBlock('Parche sugerido', data.patch), actions);
        }
        if (data.verify) output.append(element('p', `Comprueba el cambio: ${data.verify}`));
      }
      if (data.citations?.length) output.append(citations(data.citations));
    } catch (error) {
      output.replaceChildren();
      status.textContent = error.message;
      status.dataset.state = 'error';
      submit.textContent = 'Reintentar parche';
    } finally {
      busy = false;
      submit.removeAttribute('aria-disabled');
      output.removeAttribute('aria-busy');
      [nodes.select, format.select].forEach((select) => { select.disabled = false; });
    }
  });
  reset();
  panel.append(evidence, controls, status, output);
  return panel;
}

export function findingCard(finding, open, auditId, fetchPatch) {
  const details = element('details');
  details.open = open;
  const heading = element('summary');
  heading.append(
    element('span', impacts[finding.impact] ?? 'Sin clasificar', `impact ${finding.impact}`),
    element('strong', titles[finding.id] ?? finding.title),
    element('span', `${finding.count} ${finding.count === 1 ? 'elemento' : 'elementos'}`, 'count'),
  );
  const content = element('div', '', 'finding-content');
  if (finding.nodes.length) content.append(patchPanel(finding, auditId, fetchPatch));
  if (finding.reference?.startsWith('https://dequeuniversity.com/')) content.append(link('Regla de axe', finding.reference));
  details.append(heading, content);
  return details;
}
