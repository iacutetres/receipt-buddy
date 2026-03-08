'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import {
  disconnectGmail,
  getGmailAuthUrl,
  getGmailStatus,
  getInboxFiles,
  getInboxImportJobStatus,
  getMatchThreshold,
  requeueProcessedToInbox,
  resetDatabase,
  saveMatchThreshold,
  startInboxImportJob,
  runGmailSync,
  uploadReceipt
} from '../../lib/api';
import type {
  GmailStatus,
  GmailSyncResponse,
  ImportJobStatus,
  InboxResponse,
  ReceiptDetail,
  RequeueProcessedResponse,
  ResetDbResponse
} from '../../lib/types';

type SourceLog = {
  id: string;
  source: 'inbox' | 'gmail' | 'manual' | 'admin';
  status: 'ok' | 'error';
  message: string;
  detail?: string;
  at: string;
};

export default function SourcesPage() {
  const [inbox, setInbox] = useState<InboxResponse | null>(null);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importJob, setImportJob] = useState<ImportJobStatus | null>(null);

  const [gmailStatus, setGmailStatus] = useState<GmailStatus | null>(null);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const [gmailSyncResult, setGmailSyncResult] = useState<GmailSyncResponse | null>(null);
  const [gmailSubject, setGmailSubject] = useState('');
  const [gmailAfterDate, setGmailAfterDate] = useState('');
  const [gmailBeforeDate, setGmailBeforeDate] = useState('');
  const [gmailMaxMessages, setGmailMaxMessages] = useState<number>(80);

  const [manualFile, setManualFile] = useState<File | null>(null);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualResult, setManualResult] = useState<ReceiptDetail | null>(null);

  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [resetResult, setResetResult] = useState<ResetDbResponse | null>(null);
  const [requeueResult, setRequeueResult] = useState<RequeueProcessedResponse | null>(null);
  const [thresholdPct, setThresholdPct] = useState<number>(95);
  const [thresholdLoading, setThresholdLoading] = useState(false);
  const [thresholdSaving, setThresholdSaving] = useState(false);
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const [thresholdSuccess, setThresholdSuccess] = useState<string | null>(null);

  const [logs, setLogs] = useState<SourceLog[]>([]);

  const addLog = (entry: Omit<SourceLog, 'id' | 'at'>) => {
    const now = new Date();
    setLogs((prev) => [
      {
        ...entry,
        id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
        at: now.toISOString()
      },
      ...prev
    ]);
  };

  const refreshInbox = async () => {
    try {
      setInboxLoading(true);
      setInboxError(null);
      setInbox(await getInboxFiles());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo leer inbox';
      setInboxError(message);
      addLog({ source: 'inbox', status: 'error', message: 'Error actualizando inbox', detail: message });
    } finally {
      setInboxLoading(false);
    }
  };

  const refreshGmailStatus = async () => {
    try {
      setGmailError(null);
      setGmailStatus(await getGmailStatus());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo leer Gmail';
      setGmailError(message);
      addLog({ source: 'gmail', status: 'error', message: 'Error leyendo estado Gmail', detail: message });
    }
  };

  const loadMatchThreshold = async () => {
    try {
      setThresholdLoading(true);
      setThresholdError(null);
      const data = await getMatchThreshold();
      setThresholdPct(Math.round((data.threshold ?? 0.95) * 100));
    } catch (err) {
      setThresholdError(err instanceof Error ? err.message : 'No se pudo leer el umbral');
    } finally {
      setThresholdLoading(false);
    }
  };

  useEffect(() => {
    void Promise.all([refreshInbox(), refreshGmailStatus(), loadMatchThreshold()]);
    const params = new URLSearchParams(window.location.search);
    const gmailParam = params.get('gmail');
    if (gmailParam === 'connected') {
      addLog({ source: 'gmail', status: 'ok', message: 'Cuenta Gmail conectada' });
    }
    if (gmailParam === 'error') {
      addLog({ source: 'gmail', status: 'error', message: 'Conexión Gmail cancelada o fallida' });
    }
  }, []);

  const onSaveThreshold = async (event: React.FormEvent) => {
    event.preventDefault();
    const clamped = Math.min(100, Math.max(50, Math.round(Number(thresholdPct) || 0)));
    try {
      setThresholdSaving(true);
      setThresholdError(null);
      setThresholdSuccess(null);
      const response = await saveMatchThreshold(clamped / 100);
      setThresholdPct(Math.round(response.threshold * 100));
      setThresholdSuccess(`Umbral guardado en ${Math.round(response.threshold * 100)}%`);
      addLog({
        source: 'admin',
        status: 'ok',
        message: 'Umbral de coincidencia actualizado',
        detail: `${Math.round(response.threshold * 100)}%`
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo guardar el umbral';
      setThresholdError(message);
      addLog({ source: 'admin', status: 'error', message: 'Falló actualización de umbral', detail: message });
    } finally {
      setThresholdSaving(false);
    }
  };

  const onRunInboxImport = async () => {
    try {
      setImportLoading(true);
      setImportJob(null);
      const started = await startInboxImportJob();
      setImportJob(started);

      let current = started;
      while (current.status === 'queued' || current.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 800));
        current = await getInboxImportJobStatus(started.job_id);
        setImportJob(current);
      }

      if (current.status === 'failed') {
        throw new Error(current.error ?? 'Falló la importación');
      }

      addLog({
        source: 'inbox',
        status: current.errors > 0 ? 'error' : 'ok',
        message: 'Inbox import ejecutado',
        detail: `Importados ${current.imported}, duplicados ${current.duplicates}, errores ${current.errors}`
      });
      await refreshInbox();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error ejecutando inbox import';
      setInboxError(message);
      addLog({ source: 'inbox', status: 'error', message: 'Falló inbox import', detail: message });
    } finally {
      setImportLoading(false);
    }
  };

  const onConnectGmail = async () => {
    try {
      setGmailLoading(true);
      setGmailError(null);
      const { auth_url } = await getGmailAuthUrl();
      window.location.href = auth_url;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo iniciar OAuth';
      setGmailError(message);
      addLog({ source: 'gmail', status: 'error', message: 'Falló conexión Gmail', detail: message });
      setGmailLoading(false);
    }
  };

  const onSyncGmail = async () => {
    try {
      setGmailLoading(true);
      setGmailError(null);
      setGmailSyncResult(null);
      const subjectText = gmailSubject.trim();
      const afterDateText = gmailAfterDate.trim();
      const beforeDateText = gmailBeforeDate.trim();
      const queryParts: string[] = ['has:attachment', 'filename:pdf'];
      if (subjectText) queryParts.unshift(`subject:("${subjectText}")`);
      if (afterDateText) queryParts.unshift(`after:${afterDateText.replaceAll('-', '/')}`);
      if (beforeDateText) queryParts.unshift(`before:${beforeDateText.replaceAll('-', '/')}`);
      const query = queryParts.join(' ');
      const response = await runGmailSync(query, gmailMaxMessages);
      setGmailSyncResult(response);
      addLog({
        source: 'gmail',
        status: response.errors > 0 ? 'error' : 'ok',
        message: 'Gmail sync ejecutado',
        detail: `Mensajes ${response.messages_scanned}, adjuntos ${response.downloaded_files}, errores ${response.errors}`
      });
      await Promise.all([refreshInbox(), refreshGmailStatus()]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo sincronizar Gmail';
      setGmailError(message);
      addLog({ source: 'gmail', status: 'error', message: 'Falló Gmail sync', detail: message });
    } finally {
      setGmailLoading(false);
    }
  };

  const onDisconnectGmail = async () => {
    const accepted = window.confirm('Se eliminará la conexión OAuth de Gmail en esta app. ¿Continuar?');
    if (!accepted) return;
    try {
      setGmailLoading(true);
      setGmailError(null);
      await disconnectGmail();
      addLog({ source: 'gmail', status: 'ok', message: 'Gmail desconectado' });
      await refreshGmailStatus();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo desconectar Gmail';
      setGmailError(message);
      addLog({ source: 'gmail', status: 'error', message: 'Falló desconexión Gmail', detail: message });
    } finally {
      setGmailLoading(false);
    }
  };

  const onManualUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    setManualError(null);
    setManualResult(null);
    if (!manualFile) {
      setManualError('Selecciona un archivo JPG o PNG');
      return;
    }
    if (!['image/jpeg', 'image/png'].includes(manualFile.type)) {
      setManualError('Formato no soportado. Usa JPG o PNG');
      return;
    }
    try {
      setManualLoading(true);
      const response = await uploadReceipt(manualFile);
      setManualResult(response);
      addLog({
        source: 'manual',
        status: 'ok',
        message: 'Manual upload procesado',
        detail: `Ticket #${response.id} · ${response.store ?? 'N/D'} · ${response.total ?? 'N/D'}`
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error subiendo ticket';
      setManualError(message);
      addLog({ source: 'manual', status: 'error', message: 'Falló manual upload', detail: message });
    } finally {
      setManualLoading(false);
    }
  };

  const onRequeueProcessed = async () => {
    const accepted = window.confirm('Moverá todos los archivos de data/processed a data/inbox. ¿Continuar?');
    if (!accepted) return;
    try {
      setAdminLoading(true);
      setAdminError(null);
      setRequeueResult(null);
      const response = await requeueProcessedToInbox();
      setRequeueResult(response);
      addLog({
        source: 'admin',
        status: response.errors > 0 ? 'error' : 'ok',
        message: 'Requeue processed -> inbox ejecutado',
        detail: `Movidos ${response.moved}, omitidos ${response.skipped}, errores ${response.errors}`
      });
      await refreshInbox();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo mover processed a inbox';
      setAdminError(message);
      addLog({ source: 'admin', status: 'error', message: 'Falló requeue processed -> inbox', detail: message });
    } finally {
      setAdminLoading(false);
    }
  };

  const onResetDatabase = async () => {
    const accepted = window.confirm('Esto borrará receipts, items, products y aliases de la BBDD. ¿Confirmar borrado total?');
    if (!accepted) return;
    try {
      setAdminLoading(true);
      setAdminError(null);
      setResetResult(null);
      const response = await resetDatabase();
      setResetResult(response);
      addLog({
        source: 'admin',
        status: 'ok',
        message: 'BBDD reseteada',
        detail: `Receipts ${response.deleted_receipts}, items ${response.deleted_items ?? 0}, products ${response.deleted_products ?? 0}`
      });
      await refreshInbox();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo borrar la BBDD';
      setAdminError(message);
      addLog({ source: 'admin', status: 'error', message: 'Falló reset de BBDD', detail: message });
    } finally {
      setAdminLoading(false);
    }
  };

  const inboxStatus = useMemo(() => {
    if (inboxLoading || importLoading) return 'running';
    if (inboxError) return 'error';
    if ((inbox?.count ?? 0) > 0) return 'attention';
    return 'ok';
  }, [inboxLoading, importLoading, inboxError, inbox?.count]);

  const importPct = useMemo(() => {
    if (!importJob || importJob.total <= 0) return 0;
    return Math.min(100, Math.round((importJob.processed / importJob.total) * 100));
  }, [importJob]);

  const gmailCardStatus = useMemo(() => {
    if (gmailLoading) return 'running';
    if (gmailError || gmailStatus?.last_error) return 'error';
    if (!gmailStatus?.enabled) return 'attention';
    if (!gmailStatus?.connected) return 'attention';
    return 'ok';
  }, [gmailLoading, gmailError, gmailStatus]);

  const manualStatus = useMemo(() => {
    if (manualLoading) return 'running';
    if (manualError) return 'error';
    if (manualResult) return 'ok';
    return 'idle';
  }, [manualLoading, manualError, manualResult]);

  const adminStatus = useMemo(() => {
    if (adminLoading) return 'running';
    if (adminError) return 'error';
    if (resetResult || requeueResult) return 'ok';
    return 'idle';
  }, [adminLoading, adminError, resetResult, requeueResult]);

  return (
    <section className="space-y-4">
      <div className="card">
        <h2>Sources</h2>
        <p className="muted">Inbox import, Gmail sync y manual upload en un único panel operativo.</p>
        <form onSubmit={onSaveThreshold} className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="match-threshold" className="text-sm text-slate-600">
            Umbral coincidencia productos
          </label>
          <input
            id="match-threshold"
            type="number"
            min={50}
            max={100}
            className="threshold-input"
            value={thresholdPct}
            onChange={(e) => setThresholdPct(Number(e.target.value))}
            disabled={thresholdLoading || thresholdSaving}
          />
          <span className="text-sm text-slate-500">%</span>
          <button type="submit" disabled={thresholdLoading || thresholdSaving}>
            {thresholdSaving ? 'Guardando...' : 'Guardar'}
          </button>
        </form>
        {thresholdLoading ? <p className="muted mt-2">Cargando umbral...</p> : null}
        {thresholdSuccess ? <p className="success mt-2">{thresholdSuccess}</p> : null}
        {thresholdError ? <p className="error mt-2">{thresholdError}</p> : null}
        <p className="mt-2 text-sm">
          <Link href="/patterns">Abrir settings de patterns</Link>
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <article className="card">
            <CardHeader title="Gmail sync" status={gmailCardStatus} />
            {gmailStatus ? (
              <>
                <p className="text-sm text-slate-600">Estado: {gmailStatus.connected ? 'Conectado' : 'No conectado'}</p>
                <p className="text-sm text-slate-600">Cuenta: {gmailStatus.email ?? 'N/D'}</p>
                <p className="text-sm text-slate-600">Última sync: {gmailStatus.last_sync_at ?? 'N/D'}</p>
                <p className="mt-2 text-xs uppercase tracking-wide text-slate-500">Filtro de sync</p>
                <label htmlFor="gmail-subject" className="mt-1 block text-xs text-slate-500">
                  Subject
                </label>
                <input
                  id="gmail-subject"
                  type="text"
                  className="subject-input"
                  value={gmailSubject}
                  onChange={(e) => setGmailSubject(e.target.value)}
                  placeholder="subject opcional"
                />
                <label htmlFor="gmail-after-date" className="mt-2 block text-xs text-slate-500">
                  Date desde
                </label>
                <input
                  id="gmail-after-date"
                  type="date"
                  className="subject-input"
                  value={gmailAfterDate}
                  onChange={(e) => setGmailAfterDate(e.target.value)}
                />
                <label htmlFor="gmail-before-date" className="mt-2 block text-xs text-slate-500">
                  Date hasta
                </label>
                <input
                  id="gmail-before-date"
                  type="date"
                  className="subject-input"
                  value={gmailBeforeDate}
                  onChange={(e) => setGmailBeforeDate(e.target.value)}
                />
                <label htmlFor="gmail-max-messages" className="mt-2 block text-xs text-slate-500">
                  Max emails a revisar
                </label>
                <select
                  id="gmail-max-messages"
                  className="subject-input"
                  value={String(gmailMaxMessages)}
                  onChange={(e) => setGmailMaxMessages(Number(e.target.value))}
                >
                  <option value="50">50</option>
                  <option value="80">80 (default)</option>
                  <option value="100">100</option>
                  <option value="200">200</option>
                  <option value="300">300</option>
                  <option value="500">500</option>
                </select>
                {!gmailStatus.enabled ? (
                  <p className="muted mt-2">Configura variables `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI`.</p>
                ) : null}
                <div className="actions-row mt-3">
                  <button type="button" onClick={onConnectGmail} disabled={gmailLoading || !gmailStatus.enabled}>
                    {gmailLoading ? 'Conectando...' : 'Conectar'}
                  </button>
                  <button
                    type="button"
                    onClick={onSyncGmail}
                    disabled={gmailLoading || !gmailStatus.enabled || !gmailStatus.connected}
                  >
                    {gmailLoading ? 'Sincronizando...' : 'Ejecutar sync'}
                  </button>
                  <button
                    type="button"
                    className="danger-btn"
                    onClick={onDisconnectGmail}
                    disabled={gmailLoading || !gmailStatus.connected}
                  >
                    Desconectar
                  </button>
                </div>
              </>
            ) : (
              <p className="muted">Cargando estado Gmail...</p>
            )}

            {gmailError ? <p className="error">{gmailError}</p> : null}
            {gmailStatus?.last_error ? <p className="error">{gmailStatus.last_error}</p> : null}

            {gmailSyncResult ? (
              <div className="panel">
                <p className="success">Sync completada</p>
                <p>Mensajes escaneados: {gmailSyncResult.messages_scanned}</p>
                <p>Adjuntos descargados: {gmailSyncResult.downloaded_files}</p>
                <p>Errores: {gmailSyncResult.errors}</p>
              </div>
            ) : null}
          </article>

          <article className="card">
            <CardHeader title="Admin tools" status={adminStatus} />
            <p className="text-sm text-slate-600">Operaciones de mantenimiento y recuperación de importación.</p>

            <div className="actions-row mt-3">
              <button type="button" onClick={onRequeueProcessed} disabled={adminLoading}>
                {adminLoading ? 'Ejecutando...' : 'Mover processed -> inbox'}
              </button>
              <button type="button" className="danger-btn" onClick={onResetDatabase} disabled={adminLoading}>
                {adminLoading ? 'Borrando...' : 'Borrar BBDD'}
              </button>
            </div>

            {requeueResult ? (
              <div className="panel mt-3">
                <p className="success">Requeue completado</p>
                <p>Movidos: {requeueResult.moved}</p>
                <p>Omitidos: {requeueResult.skipped}</p>
                <p>Errores: {requeueResult.errors}</p>
              </div>
            ) : null}

            {resetResult ? (
              <div className="panel mt-3">
                <p className="success">BBDD borrada</p>
                <p>Receipts: {resetResult.deleted_receipts}</p>
                <p>Items: {resetResult.deleted_items ?? 0}</p>
                <p>Products: {resetResult.deleted_products ?? 0}</p>
              </div>
            ) : null}

            {adminError ? <p className="error">{adminError}</p> : null}
            <p className="muted mt-2">
              También disponible en <code>/patterns</code> la configuración de parsing por tienda.
            </p>
          </article>

          <article className="card">
            <CardHeader title="Import history" status={logs.length > 0 ? 'ok' : 'idle'} />
            {logs.length === 0 ? (
              <p className="muted">Aún no hay logs en esta sesión.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-auto pr-1">
                {logs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{sourceLabel(log.source)}</p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          log.status === 'ok' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {log.status === 'ok' ? 'ok' : 'error'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-700">{log.message}</p>
                    {log.detail ? <p className="text-xs text-slate-500">{log.detail}</p> : null}
                    <p className="mt-1 text-[11px] text-slate-400">{formatDateTime(log.at)}</p>
                  </div>
                ))}
              </div>
            )}
          </article>
        </div>

        <div className="space-y-4">
          <article className="card">
          <CardHeader title="Manual upload" status={manualStatus} />
          <form onSubmit={onManualUpload}>
            <input type="file" accept="image/jpeg,image/png" onChange={(e) => setManualFile(e.target.files?.[0] ?? null)} />
            <button type="submit" disabled={manualLoading}>
              {manualLoading ? 'Procesando...' : 'Subir y procesar'}
            </button>
          </form>
          {manualError ? <p className="error">{manualError}</p> : null}
          {manualResult ? (
            <div className="panel">
              <p className="success">Ticket procesado</p>
              <p>ID: #{manualResult.id}</p>
              <p>Tienda: {manualResult.store ?? 'N/D'}</p>
              <p>Fecha: {manualResult.date ?? 'N/D'}</p>
              <p>Total: {manualResult.total ?? 'N/D'} {manualResult.currency ?? ''}</p>
              <p>Líneas OCR: {manualResult.lines.length}</p>
            </div>
          ) : (
            <p className="muted mt-2">Subida individual para pruebas rápidas.</p>
          )}
          </article>

          <article className="card flex flex-col lg:h-[44rem]">
            <CardHeader title="Inbox import" status={inboxStatus} />
            <p className="text-sm text-slate-600">
              Carpeta: <code>{inbox?.folder ?? 'data/inbox'}</code>
            </p>
            <p className="text-sm text-slate-600">Pendientes: {inbox?.count ?? 0}</p>

            <div className="actions-row mt-3">
              <button type="button" onClick={refreshInbox} disabled={inboxLoading || importLoading}>
                {inboxLoading ? 'Actualizando...' : 'Actualizar'}
              </button>
              <button type="button" onClick={onRunInboxImport} disabled={importLoading || !inbox || inbox.count === 0}>
                {importLoading ? `Importando... ${importPct}%` : 'Ejecutar import'}
              </button>
            </div>

            {inboxError ? <p className="error">{inboxError}</p> : null}

            {importJob ? (
              <div className="panel">
                {importJob.status === 'completed' ? <p className="success">Importación completada</p> : null}
                {importJob.status === 'failed' ? <p className="error">Importación con error</p> : null}
                <p>
                  Progreso: {importJob.processed}/{importJob.total}
                </p>
                <p>Importados: {importJob.imported}</p>
                <p>Duplicados: {importJob.duplicates}</p>
                <p>Errores: {importJob.errors}</p>
                {importJob.current_file ? <p>Archivo actual: {importJob.current_file}</p> : null}
              </div>
            ) : null}

            {inbox && inbox.files.length > 0 ? (
              <ul className="clean-list mt-2 min-h-0 flex-1 overflow-auto">
                {inbox.files.slice(0, 25).map((item) => (
                  <li key={item.name}>
                    {item.name} ({Math.round(item.size_bytes / 1024)} KB)
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted mt-2">Inbox vacío.</p>
            )}
          </article>
        </div>
      </div>

    </section>
  );
}

function CardHeader({ title, status }: { title: string; status: 'ok' | 'error' | 'attention' | 'running' | 'idle' }) {
  const classes =
    status === 'ok'
      ? 'bg-emerald-100 text-emerald-800'
      : status === 'error'
        ? 'bg-rose-100 text-rose-800'
        : status === 'running'
          ? 'bg-sky-100 text-sky-800'
          : status === 'attention'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-slate-100 text-slate-600';
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-lg font-semibold">{title}</h3>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${classes}`}>{status}</span>
    </div>
  );
}

function sourceLabel(source: SourceLog['source']): string {
  if (source === 'inbox') return 'Inbox import';
  if (source === 'gmail') return 'Gmail sync';
  if (source === 'admin') return 'Admin tools';
  return 'Manual upload';
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}
