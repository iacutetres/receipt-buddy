# Receipt Buddy

Aplicación para extraer, clasificar y analizar gastos de tickets de supermercado, con OCR local, subida manual de tickets o sincronización desde Gmail, categorización automática de productos y paneles para comparar hábitos y evolución mensual del gasto.

- Backend: FastAPI + SQLite + OCR (Tesseract)
- Frontend: Next.js + TypeScript
- Datos locales: carpeta `data/` (no se sube a Git)

## Qué incluye

- Subida de tickets (`jpg/png/pdf`) y parsing OCR.
- Recepción de tickets por email (Gmail OAuth, adjuntos a `data/inbox`).
- Importación por lote desde `data/inbox`.
- Normalización de productos y asignación de categorías.
- Dashboard de gasto mensual y por categoría.
- Reglas de parsing por tienda (Patterns).

## Requisitos

- macOS, Windows o Linux
- Python 3.11+
- Node.js 18+
- npm
- Motor OCR: Tesseract (se instala aparte a nivel de sistema)

### Instalar dependencias por sistema

macOS:

```bash
brew install python node tesseract tesseract-lang
```

Windows (PowerShell con `winget`):

```powershell
winget install Python.Python.3.12
winget install OpenJS.NodeJS.LTS
winget install UB-Mannheim.TesseractOCR
```

Linux (Debian/Ubuntu):

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip nodejs npm tesseract-ocr tesseract-ocr-spa
```

Comprobar:

```bash
python3 --version
node --version
npm --version
tesseract --version
```

## Estructura del proyecto

```txt
receipt-buddy/
  backend/
  frontend/
  data/
    inbox/
    processed/
    failed/
    sqlite/
    uploads/
  scripts/
  Makefile
```

## Instalación rápida (primera vez)

### 1) Clonar

```bash
git clone <TU_REPO_URL>
cd RECEIPT_BUDDY
```

### 2) Backend

macOS/Linux:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
cd ..
```

Windows (PowerShell):

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
cd ..
```

### 3) Frontend

macOS/Linux:

```bash
cd frontend
cp .env.example .env.local
npm install
cd ..
```

Windows (PowerShell):

```powershell
cd frontend
copy .env.example .env.local
npm install
cd ..
```

## Arranque en desarrollo

macOS/Linux (desde la raíz):

```bash
make dev
```

Windows (PowerShell, dos terminales):

Terminal 1 (backend):

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Terminal 2 (frontend):

```powershell
cd frontend
npm run dev
```

Esto levanta:

- Backend en `http://127.0.0.1:8000`
- Frontend en `http://127.0.0.1:3000`

## Variables de entorno

Frontend (`frontend/.env.local`):

```env
NEXT_PUBLIC_API_BASE=http://127.0.0.1:8000
```

## Configuración Gmail (mejor explicada)

La integración de Gmail sirve para traer automáticamente adjuntos (`pdf`, `jpg`, `jpeg`, `png`) desde tu correo a `data/inbox`, para luego procesarlos como tickets.

Qué hace:

- Conectas una cuenta Google por OAuth.
- La app lee emails y descarga adjuntos compatibles.
- Los adjuntos se guardan en `data/inbox`.
- Después se importan y parsean igual que una subida manual.

### 1) Configurar Google Cloud

1. Crea un proyecto en Google Cloud.
2. Activa la Gmail API.
3. Configura OAuth consent screen.
4. Crea credenciales OAuth Client ID (tipo Web).
5. Añade este redirect URI autorizado:
   - `http://127.0.0.1:8000/api/integrations/gmail/callback`

### 2) Variables de entorno del backend (solo si vas a usar Gmail)

Configura (como mínimo):

- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REDIRECT_URI`

Opcionales recomendadas:

- `GMAIL_POST_CONNECT_REDIRECT` (vuelta al frontend tras conectar)
- `GMAIL_STATE_SECRET` (firma del estado OAuth)

Ejemplo:

```bash
export GMAIL_CLIENT_ID="..."
export GMAIL_CLIENT_SECRET="..."
export GMAIL_REDIRECT_URI="http://127.0.0.1:8000/api/integrations/gmail/callback"
export GMAIL_POST_CONNECT_REDIRECT="http://127.0.0.1:3000/upload"
export GMAIL_STATE_SECRET="una-clave-larga"
```

### 3) Uso en la aplicación

1. Arranca backend y frontend.
2. Ve a la pantalla de carga (`/upload`).
3. Pulsa **Conectar Gmail**.
4. Autoriza en Google.
5. Pulsa **Traer adjuntos** para bajarlos a `data/inbox`.
6. Ejecuta importación batch para procesarlos.

Endpoints de Gmail:

- `GET /api/integrations/gmail/status`
- `GET /api/integrations/gmail/auth-url`
- `GET /api/integrations/gmail/callback`
- `POST /api/integrations/gmail/sync`
- `POST /api/integrations/gmail/disconnect`

## Flujo mínimo de uso

1. Arranca con `make dev` (macOS/Linux) o con dos terminales (Windows).
2. Abre `http://127.0.0.1:3000`.
3. Sube un ticket en Upload o coloca archivos en `data/inbox/`.
4. Lanza importación batch desde la UI o endpoint.
5. Revisa productos, categorías y dashboard.

## Endpoints principales

- `POST /api/receipts/upload`
- `GET /api/receipts`
- `GET /api/receipts/{id}`
- `GET /api/stats/monthly`
- `GET /api/stats/categories/monthly`
- `GET /api/stats/categories/summary`
- `GET /api/patterns`
- `POST /api/patterns`
- `DELETE /api/patterns/{id}`
- `POST /api/import/run`
- `GET /api/health`

## Persistencia: qué va a Git y qué no

No se versiona (datos locales/sensibles):

- `data/sqlite/receipt_buddy.db`
- `data/inbox`, `data/processed`, `data/failed`, `PDF/`
- `.env*` (excepto ejemplos)

Sí se versiona:

- Código backend/frontend
- Seed de categorías/subcategorías en `backend/app/db_init.py`
- Seed de patterns en `backend/app/config/store_patterns.seed.json`

Nota importante:

- Cuando cambias Patterns desde la UI (`/patterns`), se actualiza automáticamente `backend/app/config/store_patterns.seed.json`.
- Así puedes commitear esos cambios y compartirlos con el equipo.

## Datos iniciales al clonar

Al iniciar backend por primera vez:

- Se crean tablas si no existen.
- Se cargan categorías/subcategorías iniciales.
- Se cargan patterns iniciales desde `backend/app/config/store_patterns.seed.json`.

## Comandos útiles

Backend solo:

```bash
cd backend
./scripts/dev-backend.sh
```

Frontend solo:

```bash
cd frontend
npm run dev
```

Import batch manual:

```bash
cd backend
source .venv/bin/activate
python -m app.import_folder
```

Tests:

```bash
cd backend
source .venv/bin/activate
pytest
```

## Troubleshooting

### `uvicorn: command not found`

Reinstala dependencias del backend dentro de `backend/.venv`:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

En Windows usa:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

### `Tesseract no está instalado`

```bash
brew install tesseract tesseract-lang
```

Windows:

```powershell
winget install UB-Mannheim.TesseractOCR
```

### El frontend no conecta con backend

Revisa `frontend/.env.local`:

```env
NEXT_PUBLIC_API_BASE=http://127.0.0.1:8000
```

## GitHub: checklist antes de push

1. `git status` y confirma que no aparecen archivos de `data/` ni `.env.local`.
2. Si cambiaste patterns en UI, revisa que `backend/app/config/store_patterns.seed.json` esté en el commit.
3. Commit y push.

## Licencia

MIT. Ver [`LICENSE`](LICENSE).
