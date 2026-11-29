# ui-audit-codex-review

Skill de Claude Code para auditar una aplicación web de forma **solo lectura**:

- **Evidencia de navegador** mediante Chrome DevTools MCP: capturas por página,
  tema y viewport; axe; teclado, foco, touch; consola, red y trazas de rendimiento.
- **Auditoría técnica** en cinco dimensiones: accesibilidad, rendimiento, theming,
  responsive design e integridad de implementación.
- **Contraste independiente con Codex**: Codex revisa las mismas páginas y fuente
  sin ver nuestros hallazgos; después ambos resultados se reconcilian, verifican y
  reportan.

Nunca modifica la aplicación auditada.

## Instalación

Claude Code descubre skills en `.claude/skills/<name>/SKILL.md`.

**Por proyecto**:

```bash
cp -r .claude/skills/ui-audit-codex-review ~/.claude/skills/
```

**Comprobar herramientas**:

```bash
python .claude/skills/ui-audit-codex-review/scripts/preflight.py
```

## Requisitos

| Herramienta | Uso | Instalación |
|---|---|---|
| Python 3.10+ | Preflight e instalación multiplataforma | python.org, paquete del sistema o Microsoft Store |
| Node 20+ | Scripts de scaffold, validación y reportes | paquete del sistema |
| Chromium/Chrome | Navegador, Lighthouse y axe | sistema o devcontainer |
| Chrome DevTools MCP | navegación, capturas, evaluación y trazas | `claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --headless --isolated` |
| Lighthouse | fallback de rendimiento | `npm i -g lighthouse` |
| axe CLI | fallback de accesibilidad | `npm i -g @axe-core/cli` |
| Codex CLI | revisión independiente principal | `npm i -g @openai/codex`, después `codex login` |
| Orca | transporte alternativo para Codex | aplicación Orca ejecutándose |
| Docker | entorno reproducible | Docker Engine o Docker Desktop |

El preflight distingue entre herramienta instalada y herramienta autenticada. La
información de autenticación nunca imprime tokens.

## Modos de auditoría

El modo se elige al crear la auditoría:

```bash
# Web: URL, Chrome MCP, axe y trazas
node scripts/new-audit.mjs web-app --platform web --target "Web app" --repo ~/src/app --url https://app.test

# iOS: SwiftUI/UIKit, VoiceOver, HIG, Dynamic Type y safe areas
node scripts/new-audit.mjs ios-app --platform ios --target "iOS app" --repo ~/src/app

# Android: Compose/Views, TalkBack, Material, IME y window sizes
node scripts/new-audit.mjs android-app --platform android --target "Android app" --repo ~/src/app

# Adaptive: ambos conjuntos de referencias y adaptividad compartida
node scripts/new-audit.mjs mobile --platform adaptive --target "Mobile app" --repo ~/src/app
```

Native mode is source-first: it does not require a URL and does not run Chrome
MCP, Lighthouse or axe CLI. Simulator/device screenshots, VoiceOver/TalkBack
captures and profiler traces are optional evidence; if they were not run, put
them in `audit.not_tested`.

## Evidencia nativa

La auditoría se decide sobre el código. `adb` y `xcrun` solo capturan evidencia:

| Plataforma | Herramienta | Captura |
|---|---|---|
| Android | `adb` | `adb -s <serial> exec-out screencap -p > evidence/<screen>/<capture>.png` |
| iOS | `xcrun simctl` | `xcrun simctl io <UDID> screenshot <path>` |

`adb` no aplica a iOS y `xcrun` no existe fuera de macOS. El preflight informa de
si están instalados y cuántos emuladores/simuladores hay arrancados.

Para apariencia y escalado:

```bash
adb -s <serial> shell cmd uimode night yes
adb -s <serial> shell settings get system font_scale
adb -s <serial> shell settings put system font_scale 1.3   # restaurar después

xcrun simctl ui <UDID> appearance dark
```

Simulador/emulador dan cobertura de tamaños y apariencias; gestos, postura y
rendimiento real requieren hardware. Di siempre qué produjo cada evidencia.

## Inicio rápido

```bash
# 0. Crear la auditoría
node .claude/skills/ui-audit-codex-review/scripts/new-audit.mjs \
  acme --target "Acme admin console" --repo ~/src/acme --url https://app.acme.test

# 1. Completar scope.md, confirmar páginas/estados con el usuario,
#    recoger evidencia y escribir los fragmentos de findings.

# 2. Ejecutar la revisión independiente; auto prefiere Codex CLI y usa Orca si hace falta
node .claude/skills/ui-audit-codex-review/scripts/run-codex-review.mjs \
  audits/acme-20261128 --transport auto --timeout 30

# 3. Validar evidencias, puntuaciones y comparación
node .claude/skills/ui-audit-codex-review/scripts/validate-findings.mjs \
  audits/acme-20261128

# 4. Generar el informe HTML y Markdown
node .claude/skills/ui-audit-codex-review/scripts/render-report.mjs \
  audits/acme-20261128
```

`--timeout` está en minutos y vale 30 por defecto. Una revisión de Codex que se
cuelga termina con un error explícito, no bloquea la auditoría indefinidamente.

### Estado de la revisión

`audit.json` registra el ciclo de vida en `codex.status`:

| Estado | Significado | Efecto en el informe |
|---|---|---|
| `none` | aún no se intentó | se muestra “sin revisión independiente” |
| `running` | en curso o worker Orca pendiente | la validación bloquea |
| `complete` | terminó y dejó `codex/review.md` | se usa en la comparación |
| `failed` | falló (cuota, auth, timeout, error) | la validación bloquea y se guarda `codex.error` |

Un intento fallido nunca conserva el `ran: true` de una ejecución anterior: se
marca `failed`, se registra el motivo y el informe no puede publicarse hasta
reintentar o declarar explícitamente que no hubo revisión.

## Transportes de Codex

El resto del pipeline solo consume `codex/review.md`; no depende del transporte.
El launcher registra el transporte elegido en `audit.json`.

### Codex CLI

Es el camino recomendado: es reproducible, automatizable y usa el sandbox de solo
lectura:

```bash
codex login
node scripts/run-codex-review.mjs audits/<slug> --transport codex-cli
```

El launcher comprueba `codex login status` antes de empezar. Si el repositorio no
es un checkout Git, añade únicamente `--skip-git-repo-check`; no concede permisos
de escritura.

### Orca Codex worker

Es el fallback cuando Codex CLI no está instalado o no está disponible:

```bash
node scripts/run-codex-review.mjs audits/<slug> --transport orca
```

El launcher inicia un worker y muestra un `dispatch_id`. Después de `worker_done`:

```bash
node scripts/run-codex-review.mjs audits/<slug> --complete <dispatch_id>
```

Mientras el worker está pendiente, `audit.json` conserva `transport:
"orca-worker"` y `dispatch_id`; el validador bloquea el informe hasta recoger el
transcript. Orca usa `current` por defecto. Para aislamiento estricto se debe
configurar un worktree nuevo.

### Auto

```bash
node scripts/run-codex-review.mjs audits/<slug> --transport auto
```

La selección es explícita y no silenciosa:

1. Codex CLI instalado y autenticado.
2. Orca instalado y ejecutándose.
3. Si ninguno está disponible, muestra los dos motivos y termina.

Si una revisión ya empezó y falla a mitad, no se lanza automáticamente una segunda
revisión de pago por otro transporte.

## Credenciales dentro del devcontainer

El devcontainer instala Chromium, ChromeDriver, Lighthouse, axe y Codex. No se
debe montar todo el directorio de Codex: contiene historial, SQLite y logs.

Primero detectar el sistema operativo y la forma de autenticación:

```bash
node scripts/resolve-codex-auth.mjs
```

El resolvedor comprueba `CODEX_AUTH_FILE`, `CODEX_HOME` y las rutas por plataforma:

| Sistema | Rutas candidatas |
|---|---|
| Linux | `$HOME/.codex/auth.json` |
| macOS | `$HOME/.codex/auth.json` |
| Windows | `%USERPROFILE%\\.codex\\auth.json`, después `%APPDATA%\\codex\\auth.json` |

El resultado contiene solo rutas y una recomendación; nunca lee ni muestra el
contenido del archivo.

### Si existe `auth.json`

Montar **solo ese archivo** como solo lectura y copiarlo a un `CODEX_HOME`
efímero dentro del contenedor. En Linux/macOS se usa Bash; en Windows,
PowerShell con Docker Desktop. Las recetas completas están en
`devcontainer/README.md`.

No montar `~/.codex` completo en `$CODEX_HOME`: además de credenciales, contiene
historial de threads, bases SQLite, logs y estado local.

### Si no existe `auth.json`

Algunas versiones de Codex guardan el login de ChatGPT en almacenamiento seguro
del sistema. En ese caso no hay una ruta de archivo que montar. Verificado en esta
versión: pasar `OPENAI_API_KEY` al contenedor **no** configura el login por sí
solo; hay que usar el flujo oficial:

```bash
printf "%s" "$OPENAI_API_KEY" | codex login --with-api-key
```

Linux/macOS:

```bash
docker run --rm -it --shm-size=1g \
  -v "$PWD":/workspace -w /workspace \
  -e OPENAI_API_KEY="$OPENAI_API_KEY" \
  -e CODEX_HOME=/home/node/codex-home \
  ui-audit-codex-review sh -lc '
    mkdir -p "$CODEX_HOME" &&
    printf "%s" "$OPENAI_API_KEY" | codex login --with-api-key &&
    exec bash
  '
```

Windows PowerShell:

```powershell
docker run --rm -it --shm-size=1g `
  -v "${PWD}:/workspace" -w /workspace `
  -e OPENAI_API_KEY="${env:OPENAI_API_KEY}" `
  -e CODEX_HOME=/home/node/codex-home `
  ui-audit-codex-review sh -lc 'mkdir -p "$CODEX_HOME" && printf "%s" "$OPENAI_API_KEY" | codex login --with-api-key && exec bash'
```

No pegar una API key en el chat, en `audit.json`, en el prompt ni en un `.env`
versionado. La clave queda solo en el `CODEX_HOME` efímero del contenedor. El
login interactivo es el último recurso porque requiere que el callback del
navegador sea accesible desde el contenedor.

## Devcontainer

Construcción desde la carpeta de la skill:

```bash
docker build -t ui-audit-codex-review devcontainer
```

Ejecución básica:

```bash
docker run --rm -it --shm-size=1g \
  -v "$PWD":/workspace -w /workspace \
  ui-audit-codex-review bash
```

El contenedor usa el usuario `node`, Chromium en `/usr/bin/chromium` y el driver
emparejado en `/usr/bin/chromedriver`. `--shm-size=1g` evita crashes de Chromium
en páginas pesadas.

Dentro del contenedor:

```bash
python scripts/preflight.py
node --check scripts/run-codex-review.mjs
```

Para Chrome MCP, Claude Code debe ejecutarse en un entorno que pueda lanzar el
servidor MCP dentro del contenedor:

```bash
claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --headless --isolated
```

El host puede tener Chromium Snap, pero Snap suele impedir CDP o acceso a ciertos
paths. El Chromium del contenedor es el camino reproducible.

## Problemas que el contenedor evita

Durante la verificación se encontraron y corrigieron estos problemas concretos:

- **Chromium/ChromeDriver desparejados**: Chromium 156 con ChromeDriver 154 hacía
  que axe fallara antes de iniciar. La imagen instala ahora `chromium-driver` y
  comprueba ambas versiones durante el build.
- **Informe sin accesibilidad propia**: axe encontró contraste insuficiente en
  textos muted, enlaces y chips, además de tablas desplazables sin foco. Se
  ajustaron los tokens y se añadió `tabindex="0"`, `role="region"` y nombres a las
  regiones de tabla.
- **Codex esperando stdin**: el launcher ya no hereda stdin del shell. Esto evita
  que una revisión quede bloqueada esperando entrada interactiva.
- **Codex colgado indefinidamente**: el launcher tiene timeout configurable de 30
  minutos por defecto.
- **Credenciales asumidas**: no se asume que siempre exista `auth.json`; se
  detecta el sistema operativo y se ofrece API key o login interactivo cuando el
  sistema usa almacenamiento seguro.

## Verificación realizada

La imagen se construyó y el pipeline se ejecutó dentro del contenedor:

- Node `22.23.5`.
- Chromium `156.0.8078.108`.
- ChromeDriver `156.0.8078.108`.
- Lighthouse `13.6.0`.
- axe-core CLI `4.14.1`.
- `new-audit → validate → render`: correcto.
- Informe HTML y Markdown: generados correctamente.
- axe del informe en tema claro: `0` violaciones.
- axe del informe en tema oscuro: `0` violaciones.
- Lighthouse contra el informe servido por HTTP: Performance `100`, Accessibility
  `100`, LCP aproximadamente `311 ms`, CLS aproximadamente `0.00003`.

El único resultado `incomplete` de axe corresponde al símbolo decorativo del botón
de tema, marcado con `aria-hidden`; no es una violación reportable.

## Artefactos

Todo queda bajo `audits/<slug>-<YYYYMMDD>/`:

```text
audit.json            # fuente única: findings, scores, rendimiento, comparación
report.html           # informe visual con tema, gráficos, capturas y filtros
report.md             # copia Markdown portable
scope.md              # páginas, estados, temas, viewports y auth boundary
findings/<group>.json # fragmento por subagente
evidence/<page>/*     # capturas, axe JSON y estados interactivos
perf/*                # trazas y Lighthouse JSON
codex/review.md       # salida de Codex, intacta
codex/prompt.md       # prompt independiente rellenado
theme.json            # tokens opcionales para el informe
```

`audits/` crece rápidamente y puede contener capturas o datos sensibles. Añádelo a
`.gitignore` salvo que los informes deban versionarse.

## Flujo interno

1. Preflight y scaffold.
2. Inventario de rutas, estados, temas, viewports y auth boundary.
3. Evidencia de navegador en paralelo: un subagente por grupo de páginas y uno de
   rendimiento.
4. Auditoría técnica con puntuación 0–4.
5. Revisión Codex independiente mediante CLI o Orca.
6. Reconciliación: `both`, `claude-only`, `codex-only`, `rejected`.
7. Validación de evidencias y generación del informe.

La validación rechaza P0/P1 sin `file:line` o sin pasos más un artefacto existente,
capturas inexistentes, puntuaciones inválidas y comparaciones Codex incompletas.

## Limitaciones conocidas

- El Chrome DevTools MCP debe estar accesible desde la sesión de Claude Code; no
  puede verificarse desde un shell normal.
- El login almacenado por el sistema operativo puede no producir un archivo
  `auth.json`; usar API key o login interactivo en ese caso.
- Orca requiere que la aplicación esté ejecutándose; si no, el fallback informa el
  motivo y no simula una revisión independiente.
- Las capturas estrechas prueban layout responsive, no gestos táctiles reales.
- El informe debe terminar con `audit.not_tested`; lectores de pantalla reales,
  teléfonos físicos y otros navegadores no se consideran cubiertos por defecto.

## Referencias

- Skill principal: `SKILL.md`.
- Rúbrica nativa: `references/native-rubric.md`.
- Referencia iOS: `references/ios.md`; Android: `references/android.md`.
- Contrato de datos: `references/finding-schema.md`.
- Receta Chrome MCP: `references/browser-mcp.md`.
- Rubrica técnica: `references/technical-rubric.md`.
- Especificación del informe: `references/report-template.md`.
- Codex y transportes: `references/codex-prompt.md`.
- Devcontainer: `devcontainer/README.md`.
