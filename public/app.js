import { element, findingCard } from './findings.js';

const get = (selector) => document.querySelector(selector);
const authPanel = get('#auth');
const workspace = get('#workspace');
const connection = get('#connection');
const notice = get('#notice');
const report = get('#report');
const summary = get('#scan-summary');
const rescan = get('#rescan');
const scanControls = document.querySelectorAll('#scan button, .sample, #rescan');
let db;
let session;
let channel;
let currentUser;
let lastInput;
let submittedId;
let latest;

async function fetchPatch(auditId, input) {
  let response;
  try {
    response = await fetch('/api/audits/' + auditId + '/patches', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}),
      },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error('Se interrumpió la conexión. Reintenta el parche.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? 'No se pudo preparar el parche. Reintenta.');
  return data;
}

function show(audit) {
  // The HTTP response and Realtime can deliver the same terminal report.
  // Preserve the open finding, focus and patch request when that happens.
  if (latest?.id === audit.id && (latest.status === audit.status || audit.status === 'running')) return;
  latest = audit;
  report.replaceChildren();
  if (audit.status === 'running') {
    summary.textContent = 'Chromium está renderizando la página y evaluando su accesibilidad…';
    return;
  }
  if (audit.status === 'error') {
    summary.textContent = audit.error;
    return;
  }
  const { findings, manualChecks, axeVersion } = audit.report;
  const url = audit.report.finalUrl ?? audit.url;
  summary.textContent = `${url} · axe-core ${axeVersion}`;
  const counts = element('p', `${findings.length} ${findings.length === 1 ? 'regla con infracciones' : 'reglas con infracciones'} · ${manualChecks} por revisar manualmente`, 'report-count');
  report.append(counts);
  if (!findings.length) report.append(element('p', 'El escaneo automático no detectó infracciones.', 'empty'));
  findings.forEach((finding, index) => report.append(findingCard(finding, index === 0, audit.id, fetchPatch)));
}

async function syncLatest(user) {
  const { data, error } = await db.from('accessibility_audits').select('*')
    .eq('owner_id', user).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!error && data && currentUser === user && !submittedId && (!latest?.created_at || latest.created_at <= data.created_at)) show(data);
}

function applySession(next) {
  session = next;
  const user = next?.user.id;
  authPanel.hidden = Boolean(user);
  workspace.hidden = !user;
  get('#logout').hidden = !user;
  if (user === currentUser) return;
  if (channel) void db.removeChannel(channel);
  currentUser = user;
  latest = null;
  submittedId = null;
  lastInput = null;
  scanControls.forEach((button) => { button.disabled = false; });
  rescan.hidden = true;
  report.replaceChildren();
  summary.textContent = 'Los hallazgos aparecerán aquí después del escaneo.';
  connection.textContent = user ? 'Conectando a Realtime…' : 'Sesión cerrada';
  connection.dataset.state = 'offline';
  if (!user) return;
  // Defer SDK calls until the auth state callback has returned.
  setTimeout(() => {
    if (currentUser !== user) return;
    channel = db.channel(`audit-board-${user}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'accessibility_audits', filter: `owner_id=eq.${user}` }, ({ new: audit }) => {
        if (currentUser === user && (!submittedId || submittedId === audit.id)) show(audit);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'accessibility_audits', filter: `owner_id=eq.${user}` }, ({ new: audit }) => {
        if (currentUser === user && ((!submittedId && (!latest || latest.id === audit.id)) || submittedId === audit.id)) show(audit);
      })
      .subscribe((status) => {
        if (currentUser !== user) return;
        connection.textContent = status === 'SUBSCRIBED' ? 'Realtime conectado' : 'Realtime reconectando…';
        connection.dataset.state = status === 'SUBSCRIBED' ? 'online' : 'offline';
        if (status === 'SUBSCRIBED') void syncLatest(user);
      });
    void syncLatest(user);
  }, 0);
}

async function run(input) {
  if (submittedId) return;
  const id = crypto.randomUUID();
  submittedId = id;
  lastInput = input;
  notice.textContent = '';
  rescan.hidden = false;
  scanControls.forEach((button) => { button.disabled = true; });
  show({ id, status: 'running' });
  try {
    const response = await fetch('/api/audits', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify({ ...input, id }),
    });
    const audit = await response.json();
    if (id !== submittedId) return;
    if (!response.ok) throw new Error(audit.error);
    if (latest?.id !== id || latest.status === 'running') show(audit);
  } catch (error) {
    if (id === submittedId) show({ id, status: 'error', error: error.message });
  } finally {
    if (id === submittedId) {
      submittedId = null;
      scanControls.forEach((button) => { button.disabled = false; });
    }
  }
}

get('#scan').addEventListener('submit', (event) => {
  event.preventDefault();
  void run({ target: get('#target').value });
});
document.querySelectorAll('.sample').forEach((button) => {
  button.addEventListener('click', () => void run({ sample: button.dataset.sample }));
});
rescan.addEventListener('click', () => { if (lastInput) void run(lastInput); });

get('#login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  notice.textContent = 'Iniciando sesión…';
  try {
    const { error } = await db.auth.signInWithPassword({
      email: get('#email').value, password: get('#password').value,
    });
    notice.textContent = error ? 'No se pudo iniciar sesión. Verifica tus credenciales.' : '';
    if (!error) event.target.reset();
  } catch {
    notice.textContent = 'Supabase no respondió. Intenta de nuevo.';
  } finally {
    submit.disabled = false;
  }
});
get('#logout').addEventListener('click', async () => {
  const { error } = await db.auth.signOut({ scope: 'local' });
  notice.textContent = error ? 'No se pudo cerrar sesión.' : '';
});

async function start() {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error('Configuración no disponible.');
  const config = await response.json();
  if (config.local) {
    connection.textContent = 'Modo local';
    workspace.hidden = false;
    return;
  }
  db = window.supabase.createClient(config.url, config.key);
  db.auth.onAuthStateChange((_event, next) => applySession(next));
}

start().catch(() => {
  connection.textContent = 'Conexión interrumpida';
  notice.textContent = 'No se pudo cargar la configuración. Recarga para reintentar.';
});
