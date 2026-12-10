const get = (selector) => document.querySelector(selector);

function errorMessage(error, registering) {
  switch (error.code) {
    case 'email_not_confirmed':
      return 'Confirma tu correo antes de iniciar sesión.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Espera unos minutos antes de intentarlo de nuevo.';
    case 'email_address_not_authorized':
    case 'unexpected_failure':
      return 'El proyecto no pudo enviar la confirmación. Contacta con quien administra ClearDOM.';
    case 'email_address_invalid':
      return 'Ingresa una dirección de correo válida.';
    case 'weak_password':
      return 'Elige una contraseña más larga y difícil de adivinar.';
    case 'user_already_exists':
      return 'Si ya tienes una cuenta, inicia sesión.';
    case 'signup_disabled':
      return 'El registro está desactivado en Supabase.';
    default:
      return registering ? 'No se pudo completar el registro. Intenta de nuevo.'
        : 'No se pudo iniciar sesión. Verifica tus credenciales.';
  }
}

export function bindAuth(auth, { registration }) {
  const login = get('#login');
  const register = get('#register');
  const toggle = get('#auth-toggle');
  const resend = get('#auth-resend');
  const feedback = get('#auth-notice');
  const confirmation = get('#register-confirmation');
  const emailRedirectTo = new URL('/auditoria', window.location.origin).href;
  let pendingEmail = '';
  let busy = false;

  function message(text, isError = false) {
    feedback.textContent = text;
    feedback.dataset.state = isError ? 'error' : 'info';
  }

  function showRegistration(open) {
    login.hidden = open;
    register.hidden = !open;
    get('#auth-title').textContent = open ? 'Crea tu cuenta' : 'Inicia sesión';
    toggle.textContent = open ? 'Volver al inicio de sesión' : 'Crear una cuenta';
    (open ? get('#register-email') : get('#email')).focus();
  }

  function setBusy(next, button) {
    busy = next;
    for (const control of [toggle, resend, button]) control.disabled = next;
  }

  function offerConfirmation(email) {
    pendingEmail = email;
    resend.hidden = !registration;
    get('#email').value = email;
    if (!register.hidden) showRegistration(false);
  }

  login.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const submit = event.submitter;
    const email = get('#email').value.trim();
    setBusy(true, submit);
    message('Iniciando sesión…');
    try {
      const { error } = await auth.signInWithPassword({ email, password: get('#password').value });
      if (error) {
        if (error.code === 'email_not_confirmed') offerConfirmation(email);
        return message(errorMessage(error, false), true);
      }
      login.reset();
      resend.hidden = true;
      message('');
    } catch {
      message('Supabase no respondió. Intenta de nuevo.', true);
    } finally {
      setBusy(false, submit);
    }
  });

  if (!registration) return;
  toggle.parentElement.hidden = false;
  toggle.addEventListener('click', () => {
    message('');
    resend.hidden = true;
    showRegistration(register.hidden);
  });

  function comparePasswords() {
    const password = get('#register-password').value;
    confirmation.setCustomValidity(confirmation.value && confirmation.value !== password
      ? 'Las contraseñas no coinciden.' : '');
  }
  confirmation.addEventListener('input', comparePasswords);
  get('#register-password').addEventListener('input', comparePasswords);

  register.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const submit = event.submitter;
    const email = get('#register-email').value.trim();
    setBusy(true, submit);
    message('Creando tu cuenta…');
    try {
      const { data, error } = await auth.signUp({
        email, password: get('#register-password').value, options: { emailRedirectTo },
      });
      if (error) return message(errorMessage(error, true), true);
      register.reset();
      if (data.session) {
        showRegistration(false);
        return message('');
      }
      offerConfirmation(email);
      message('Revisa tu bandeja de entrada y confirma tu correo antes de entrar.');
    } catch {
      message('Supabase no respondió. Intenta de nuevo.', true);
    } finally {
      setBusy(false, submit);
    }
  });

  resend.addEventListener('click', async () => {
    if (busy || !pendingEmail) return;
    setBusy(true, resend);
    message('Solicitando una nueva confirmación…');
    try {
      const { error } = await auth.resend({ type: 'signup', email: pendingEmail, options: { emailRedirectTo } });
      message(error ? errorMessage(error, true) : 'Revisa tu bandeja de entrada para confirmar el correo.', Boolean(error));
    } catch {
      message('Supabase no respondió. Intenta de nuevo.', true);
    } finally {
      setBusy(false, resend);
    }
  });
}
