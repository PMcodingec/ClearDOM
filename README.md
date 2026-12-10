# ClearDOM

Demo de auditoría automática de accesibilidad. Chromium renderiza una página y axe-core devuelve las infracciones de las reglas WCAG habilitadas. El tablero muestra impacto, selector, HTML y sugerencias copiables para las reglas más comunes.

## Ejecutar

Requiere Node.js 22 y un proyecto de Supabase.

```powershell
npm ci
npx playwright install chromium
supabase link --project-ref TU_PROYECTO
supabase db push
Copy-Item .env.example .env
```

Configura `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en `.env`. Ejecuta `npm start` y abre http://127.0.0.1:3000. Si Chrome ya está instalado, puedes usar `CHROMIUM_CHANNEL=chrome`.

En `/auditoria`, **Crear una cuenta** usa el registro por correo y contraseña de Supabase Auth. Si el proyecto exige confirmación, agrega `https://cleardom.onrender.com/auditoria` y las URLs locales que uses a las Redirect URLs de Supabase, y configura SMTP propio para enviar correos fuera del equipo del proyecto. El registro y el acceso de cuentas autenticadas están habilitados por defecto. Para una demo cerrada, configura `PUBLIC_REGISTRATION=false` y `AUDIT_ALLOWED_EMAILS` con las cuentas autorizadas.

La aplicación utiliza la clave pública y el JWT de cada usuario. La migración restringe los reportes por propietario y habilita Postgres Changes. En dos pestañas con la misma cuenta, inicia un escaneo en una y observa el resultado en la otra.

Puedes ejecutar `npm start` sin `.env` para probar el motor en modo local. En ese modo la aplicación escucha solo en loopback y los hallazgos permanecen en el navegador durante la sesión de la página.

## Recorrido de la demo

1. Ejecuta **Muestra con fallos**. Detecta un botón sin nombre, una imagen sin texto alternativo y un campo sin etiqueta.
2. Abre un hallazgo y copia la corrección sugerida.
3. Ejecuta **Muestra corregida**. Las tres infracciones de la muestra dejan de aparecer.
4. Escanea una URL pública real y revisa el resultado, incluso si el motor devuelve cero infracciones.

## Publicar

El Dockerfile construye el servidor y Chromium. El host debe permitir el sandbox de Chromium para el usuario sin privilegios. Configura las variables de Supabase y de acceso fuera de la imagen. Para una presentación se puede publicar el puerto local mediante un Quick Tunnel de Cloudflare con Supabase Auth activo y la lista de cuentas autorizadas configurada. El enlace dura mientras corren ambos procesos.

En Render, crea un **Web Service** enlazado a `PMcodingec/ClearDOM`, rama `main`, con runtime **Docker**, Dockerfile en `./Dockerfile` y health check `/healthz`. Configura `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` y `OPENAI_API_KEY` como variables del servicio. Render proporciona `PORT` y la imagen ya define `HOST=0.0.0.0`. Deja `CHROMIUM_CHANNEL` sin configurar para usar Chromium de Playwright. Tras el despliegue, comprueba un escaneo desde el tablero además del health check.

Cada auditoría cubre una página HTML a tamaño de escritorio. Los resultados automáticos se complementan con pruebas manuales.

## Parches con IA y referencias WCAG

Configura `OPENAI_API_KEY` en `.env` y aplica las migraciones. Indexa los 55 criterios A y AA de la [recomendación WCAG 2.2](https://www.w3.org/TR/2024/REC-WCAG22-20241212/) con este comando. La clave de administración se suministra únicamente en el entorno del proceso de ingesta.

```powershell
npm run index:wcag
```

El escáner consulta las auditorías con el JWT del propietario. El servidor recupera el HTML guardado, extrae los criterios asociados por axe y clasifica su orientación normativa en pgvector. Al pulsar **Generar parche con IA**, envía el fragmento acotado y los criterios recuperados al proveedor configurado. La cita oficial se arma en el servidor a partir de las filas recuperadas. El usuario puede elegir HTML, React o Tailwind y copiar la propuesta o revisar el contexto que falta.
