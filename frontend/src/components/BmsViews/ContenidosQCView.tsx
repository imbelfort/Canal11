import { useToast } from '../../context/ToastContext';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileVideo, Folder, LibraryBig, MessageSquare, RefreshCw, Upload, X } from 'lucide-react';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { bmsApi } from '../../services/bmsApi';
import { BASE_URL, requestJson } from '../../services/api/client';
import { type AnalysisProgress, type UploadProgress, catalogVideoSizeLimit, catalogVideoUrl, mediaHeaders, qualityLabels, reanalyzeCatalogVideo, uploadCatalogVideo, type MediaQuality } from '../../services/parrillaMedia';
import { mediaDuration } from '../Common/MediaDetails';

interface QualityFile {
  id: number;
  titulo: string;
  ruta: string;
  duracion_ms: number;
  created_at?: string;
  qc: MediaQuality | null;
  programa: { id: number; titulo: string } | null;
  spots: { id: number; titulo_spot: string }[];
}

type UploadResult = QualityFile & { name: string };
interface MamPage {
  files: QualityFile[];
  months: { month: string; count: number }[];
  total: number;
  pages: number;
}

const megabytes = (value: number) => (value / 1_000_000).toFixed(2);
const fileKey = (file: File) => JSON.stringify([file.name, file.size, file.lastModified]);
const metric = (value?: number | string | null) =>
  value && Number(value) > 0 ? `${(Number(value) / 1_000_000).toFixed(2)} Mbps` : '—';
const date = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' });
const monthFormat = new Intl.DateTimeFormat('es-BO', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const monthLabel = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));
const resolution = (qc?: MediaQuality | null) => qc?.video?.width && qc.video.height ? `${qc.video.width} × ${qc.video.height}` : '—';
const duration = (file: QualityFile) => {
  const ms = file.qc?.duration_ms || file.duracion_ms;
  return ms > 0 ? mediaDuration(ms) : '—';
};
const format = (file: QualityFile) => (file.qc?.extension || file.ruta.split('.').at(-1))?.toUpperCase() || '—';
const placement = (file: QualityFile) => file.programa?.titulo ?? (file.spots.map(spot => spot.titulo_spot).join(', ') || 'Sin vincular');

function QualityBadge({ qc }: { qc?: MediaQuality | null }) {
  return <span className="audit-status" data-state={qc?.status === 'APROBADO_TECNICO' ? 'EMITIDO_CORRECTO' : qc?.status === 'OBSERVADO' || qc?.status === 'RECHAZADO' ? 'FALLA_TECNICA' : undefined}>
    {qc ? qualityLabels[qc.status] : 'Sin análisis'}
  </span>;
}

function QualityReport({ file }: { file: QualityFile }) {
  const { qc } = file;
  const video = qc?.video;
  const audio = qc?.audio;
  const [frames, period = 1] = (video?.avg_frame_rate ?? '').split('/').map(Number);
  const fps = frames > 0 && period > 0 ? `${(frames / period).toLocaleString('es-BO', { maximumFractionDigits: 3 })} fps` : '—';
  const groups = [
    { label: 'Archivo', rows: [
      ['Contenedor', [format(file), qc?.format_name].filter(Boolean).join(' · ')],
      ['Duración', duration(file)], ['Tamaño', qc?.size_bytes ? `${megabytes(qc.size_bytes)} MB` : null], ['Bitrate total', metric(qc?.bit_rate)],
    ] },
    { label: 'Video', rows: [
      ['Códec', video?.codec_name?.toUpperCase()], ['Perfil', video?.profile], ['Resolución', resolution(qc)], ['Cuadros por segundo', fps],
      ['Aspecto', video?.display_aspect_ratio], ['Píxeles', video?.pix_fmt], ['Barrido', video?.field_order === 'progressive' ? 'Progresivo' : video?.field_order], ['Bitrate', metric(video?.bit_rate)],
    ] },
    { label: 'Audio', rows: [
      ['Pista', audio ? 'Detectada' : video ? 'Sin pista de audio' : null], ['Códec', audio?.codec_name?.toUpperCase()],
      ['Canales', [audio?.channels, audio?.channel_layout].filter(Boolean).join(' · ')],
      ['Muestreo', Number(audio?.sample_rate) > 0 ? `${Number(audio?.sample_rate) / 1000} kHz` : null], ['Bitrate', metric(audio?.bit_rate)],
    ] },
  ];

  return <div className="qc-report">
    <header><QualityBadge qc={qc} /><small>{qc?.checked_at ? `Verificado el ${date.format(new Date(qc.checked_at))}` : 'Sin fecha de verificación'}</small></header>
    <div className="qc-report-grid">{groups.map(group => <section key={group.label}>
      <h4>{group.label}</h4>
      <dl>{group.rows.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || '—'}</dd></div>)}</dl>
    </section>)}</div>
    <section className="qc-report-notes"><h4>Hallazgos y observaciones</h4>
      {qc?.status === 'APROBADO_TECNICO' && (qc.manual_approval
        ? <p>Aprobado manualmente por {qc.manual_approval.author}.</p>
        : !qc.issues?.length && <p>El control automático no reportó fallas.</p>)}
      {!qc && <p>Ejecuta la verificación para obtener los datos técnicos.</p>}
      <QualityFindings qc={qc} />
      {!qc?.operator_note && <small>Sin observación de Contenidos.</small>}
    </section>
  </div>;
}

const analysisMessages: Record<AnalysisProgress['stage'], string> = {
  starting: 'Iniciando revisión',
  checking: 'Buscando el archivo',
  reading: 'Revisando el video y el audio',
  saving: 'Guardando el resultado',
};

function QualityProgress({ title, percent, message }: { title: string; percent: number | null; message: string }) {
  return (
    <div className="quality-progress">
      <div className="quality-progress-heading" role="status">
        <strong>{title}</strong>
        {percent !== null && <span>{percent}%</span>}
      </div>
      <progress max={100} value={percent ?? undefined} aria-label={title} />
      <small>{message}</small>
    </div>
  );
}

function IngestProgress({ progress, file }: { progress: UploadProgress; file: string }) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((clock - progress.updatedAt) / 1000));
  if (progress.phase === 'qc') {
    return <QualityProgress title="Verificando video y audio" percent={null}
      message={`${file} · Transferencia completa · ${elapsed} s esperando el informe del servidor`} />;
  }
  const sent = progress.totalBytes === null ? `${megabytes(progress.bytesSent)} MB enviados`
    : `${megabytes(progress.bytesSent)} de ${megabytes(progress.totalBytes)} MB enviados`;
  return <QualityProgress title="Subiendo video" percent={progress.percent}
    message={`${file} · ${sent}${elapsed >= 5 ? ` · Sin nuevos datos de progreso hace ${elapsed} s` : ''}`} />;
}

function QualityFindings({ qc }: { qc?: MediaQuality | null }) {
  const note = qc?.operator_note;
  return (
    <div className="quality-findings">
      {qc?.status === 'OBSERVADO' && <small><strong>Bloqueado para Parrilla.</strong> Corrige el archivo de origen e ingesta la versión corregida.</small>}
      {qc?.rejection && <div className="quality-operator-note">
        <strong>Motivo del rechazo</strong>
        <p>{qc.rejection.text}</p>
        <small>{qc.rejection.author} · {new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' }).format(new Date(qc.rejection.updated_at))}</small>
      </div>}
      {qc?.status === 'PENDIENTE' && <small><strong>Pendiente de verificación.</strong> Vuelve a verificar antes de programar el archivo.</small>}
      {qc?.issues?.length ? <ul aria-label="Hallazgos del análisis">{qc.issues.map(issue => <li key={issue}>{issue}</li>)}</ul> : null}
      {note && <div className="quality-operator-note">
        <strong>Observación de Contenidos</strong>
        <p>{note.text}</p>
        <small>{note.author} · {new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' }).format(new Date(note.updated_at))}</small>
      </div>}
    </div>
  );
}

export function ContenidosQCView() {
  const notify = useToast();
  const [programs, setPrograms] = useState<{ id: number; titulo: string }[]>([]);
  const [files, setFiles] = useState<QualityFile[]>([]);
  const [months, setMonths] = useState<MamPage['months']>([]);
  const [month, setMonth] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [program, setProgram] = useState('');
  const [uploadProgram, setUploadProgram] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [queueWarnings, setQueueWarnings] = useState<string[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [query, setQuery] = useState('');
  const [qcStatus, setQcStatus] = useState('');
  const [correcting, setCorrecting] = useState<QualityFile | null>(null);
  const [noteTarget, setNoteTarget] = useState<{ id: number; title: string; qc?: MediaQuality | null; reject: boolean } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);
  const [approval, setApproval] = useState<QualityFile | null>(null);
  const [approvalDuration, setApprovalDuration] = useState('');
  const [approvalSaving, setApprovalSaving] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [noteError, setNoteError] = useState('');
  const [linkFile, setLinkFile] = useState<QualityFile | null>(null);
  const [linkProgram, setLinkProgram] = useState('');
  const [linkSaving, setLinkSaving] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [review, setReview] = useState<QualityFile | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [activeUpload, setActiveUpload] = useState<number | null>(null);
  const uploadReport = useRef<HTMLElement>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState('');
  const [analysisProgress, setAnalysisProgress] = useState<{ id: number; progress: AnalysisProgress } | null>(null);
  const [analysisError, setAnalysisError] = useState('');
  const operationInProgress = Boolean(busy || analysisProgress);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [programError, setProgramError] = useState('');
  const [fileError, setFileError] = useState('');

  useEffect(() => {
    if (ingestOpen && !busy && results.length && window.matchMedia('(max-width: 850px)').matches) {
      uploadReport.current?.scrollIntoView({ block: 'start' });
    }
  }, [ingestOpen, busy, results.length]);

  useEffect(() => {
    let active = true;
    bmsApi.getProgramas().then(data => { if (active) setPrograms(data); })
      .catch(err => { if (active) setProgramError(err.message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingFiles(true);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ mam: '1', page: String(page) });
      if (month) params.set('month', month);
      if (program) params.set('program_id', program);
      if (query.trim()) params.set('q', query.trim());
      if (qcStatus) params.set('qc_status', qcStatus);
      requestJson<MamPage>(`${BASE_URL}/parrilla/qc?${params}`, { headers: mediaHeaders(), signal: controller.signal })
        .then(data => {
          if (controller.signal.aborted) return;
          setMonths(data.months);
          setPages(data.pages);
          setTotal(data.total);
          if (page > data.pages) { setPage(data.pages); return; }
          setFiles(data.files);
          setFileError('');
        })
        .catch(err => { if (!controller.signal.aborted) setFileError(err.message); })
        .finally(() => { if (!controller.signal.aborted) setLoadingFiles(false); });
    }, 160);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [program, query, qcStatus, month, page, revision]);

  const openIngest = (file: QualityFile | null = null) => {
    setCorrecting(file);
    setUploadProgram(file ? String(file.programa?.id ?? 'spot') : program);
    setPendingFiles([]);
    setQueueWarnings([]);
    setDraggingFiles(false);
    setResults([]);
    setActiveUpload(null);
    setFeedback('');
    setError('');
    setIngestOpen(true);
  };

  const queueFiles = (selected: File[]) => {
    if (operationInProgress || !selected.length) return;
    const names = new Set(pendingFiles.map(fileKey));
    const rejected: string[] = [];
    const added: File[] = [];
    for (const file of selected) {
      const issue = !file.size ? 'archivo vacío' : file.size > catalogVideoSizeLimit ? 'supera 500 MB'
        : !/\.(mp4|webm|og[gv])$/i.test(file.name) && !['video/mp4', 'video/webm', 'video/ogg'].includes(file.type)
          ? 'formato no admitido' : names.has(fileKey(file)) ? 'ya está en la cola' : '';
      if (issue) {
        rejected.push(`${file.name}: ${issue}.`);
      } else {
        names.add(fileKey(file));
        added.push(file);
      }
    }
    setPendingFiles(previous => [...previous, ...added]);
    setQueueWarnings(rejected);
  };

  const openNote = (id: number, title: string, qc?: MediaQuality | null, reject = false) => {
    setNoteTarget({ id, title, qc, reject });
    setNoteText(reject ? '' : qc?.operator_note?.text ?? '');
    setNoteError('');
  };

  const openApproval = (file: QualityFile) => {
    setApproval(file);
    setApprovalDuration(file.duracion_ms > 0 ? String(file.duracion_ms / 1000) : '');
    setApprovalError('');
  };

  const approve = async () => {
    if (!approval || approvalSaving) return;
    setApprovalSaving(true);
    setApprovalError('');
    try {
      const updated = await requestJson<QualityFile>(`${BASE_URL}/parrilla/qc/${approval.id}/aprobar`, {
        method: 'PATCH',
        headers: { ...mediaHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ duration_ms: Math.round(Number(approvalDuration) * 1000) }),
      });
      setFiles(previous => previous.map(file => file.id === updated.id ? updated : file));
      setResults(previous => previous.map(file => file.id === updated.id ? { ...file, ...updated } : file));
      setReview(previous => previous?.id === updated.id ? updated : previous);
      setApproval(null);
      notify('Video aprobado manualmente.');
    } catch (err) {
      setApprovalError((err as Error).message);
    } finally {
      setApprovalSaving(false);
    }
  };

  const saveNote = async () => {
    if (!noteTarget || noteSaving) return;
    setNoteSaving(true);
    setNoteError('');
    try {
      const updated = await requestJson<QualityFile>(`${BASE_URL}/parrilla/qc/${noteTarget.id}/observacion`, {
        method: 'PATCH',
        headers: { ...mediaHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ observacion: noteText.trim(), rechazar: noteTarget.reject }),
      });
      setFiles(previous => previous.map(file => file.id === updated.id ? updated : file));
      setResults(previous => previous.map(result => result.id === updated.id ? { ...result, ...updated } : result));
      setReview(previous => previous?.id === updated.id ? updated : previous);
      const message = noteTarget.reject ? `Archivo rechazado. «${noteTarget.title}» quedó en cuarentena.`
        : `Observación ${noteText.trim() ? 'guardada' : 'retirada'} para «${noteTarget.title}».`;
      notify(message);
      setFeedback(message);
      setNoteTarget(null);
    } catch (err) {
      setNoteError((err as Error).message);
      notify((err as Error).message, 'error');
    } finally {
      setNoteSaving(false);
    }
  };

  const upload = async () => {
    if (!pendingFiles.length || !uploadProgram || operationInProgress) return;
    setError('');
    setFeedback('');
    setBusy(pendingFiles[0].name);
    setQueueWarnings([]);
    const currentResults: UploadResult[] = [];
    const programId = uploadProgram === 'spot' ? null : Number(uploadProgram);
    try {
      for (const file of pendingFiles) {
        try {
          const saved = await uploadCatalogVideo(file, programId, progress => {
            setUploadProgress(progress);
            setBusy(file.name);
          });
          const linkedProgram = programs.find(item => item.id === programId);
          const result: UploadResult = {
            id: Number(saved.id.slice('archivo:'.length)),
            name: file.name,
            titulo: saved.titulo,
            ruta: saved.ruta,
            duracion_ms: saved.duracion_ms,
            qc: saved.qc ?? null,
            programa: linkedProgram ?? null,
            spots: [],
          };
          currentResults.push(result);
          if (currentResults.length === 1) setActiveUpload(result.id);
          setPendingFiles(previous => previous.slice(1));
          setResults(previous => [...previous, result]);
        } catch (err) {
          const message = `${file.name}: ${(err as Error).message}`;
          setError(message);
          notify(message, 'error');
          break;
        }
      }
      if (currentResults.length) {
        setProgram(programId ? String(programId) : '');
        setQuery('');
        setQcStatus('');
        setMonth('');
        setPage(1);
        const approved = currentResults.filter(result => result.qc?.status === 'APROBADO_TECNICO').length;
        const observed = currentResults.filter(result => result.qc?.status === 'OBSERVADO').length;
        const complete = currentResults.length === pendingFiles.length && approved === currentResults.length;
        notify(`Ingesta · ${approved} aprobados de ${currentResults.length} archivos guardados.`, complete ? 'success' : 'warning');
        setFeedback(`Guardados: ${currentResults.length}. Aprobados: ${approved}. Observados: ${observed}. Pendientes: ${currentResults.length - approved - observed}.`);
      }
    } finally {
      setRevision(value => value + 1);
      setBusy('');
      setUploadProgress(null);
    }
  };

  const analyze = async (file: QualityFile) => {
    if (operationInProgress) return;
    setReview(file);
    setAnalysisError('');
    setAnalysisProgress({ id: file.id, progress: { percent: 0, stage: 'starting' } });
    try {
      const updated = await reanalyzeCatalogVideo<QualityFile>(file.id, progress => setAnalysisProgress({ id: file.id, progress }));
      setFiles(previous => previous.map(item => item.id === updated.id ? { ...item, ...updated } : item));
      setReview(updated);
      setResults(previous => previous.map(result => result.id === updated.id ? { ...result, ...updated } : result));
      setRevision(value => value + 1);
      const status = updated.qc?.status;
      notify(`${file.titulo} · ${status ? qualityLabels[status] : 'Sin resultado'}`, status === 'APROBADO_TECNICO' ? 'success' : 'warning');
    } catch (err) {
      notify((err as Error).message, 'error');
      setAnalysisError((err as Error).message);
    } finally {
      setAnalysisProgress(null);
    }
  };

  const saveLink = async () => {
    if (!linkFile || linkSaving) return;
    setLinkSaving(true);
    setLinkError('');
    try {
      const updated = await requestJson<QualityFile>(`${BASE_URL}/parrilla/archivos/${linkFile.id}/programa`, {
        method: 'PUT',
        headers: { ...mediaHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ program_id: linkProgram ? Number(linkProgram) : null }),
      });
      setFiles(previous => previous.flatMap(file => file.id !== updated.id ? [file]
        : !program || String(updated.programa?.id) === program ? [updated] : []));
      setRevision(value => value + 1);
      notify(updated.programa ? 'Vínculo con el programa actualizado.' : 'Archivo desvinculado del programa.');
      setFeedback(updated.programa ? `Archivo vinculado a ${updated.programa.titulo}.` : 'Archivo desvinculado y conservado en MAM.');
      setError('');
      setReview(previous => previous?.id === updated.id ? updated : previous);
      setLinkFile(null);
    } catch (err) {
      setLinkError((err as Error).message);
      notify((err as Error).message, 'error');
    } finally {
      setLinkSaving(false);
    }
  };

  return (
    <div className="bms-container">
      <div className="bms-content-area">
        <section className="bms-card quality-view">
          <header className="program-catalog-header">
            <div><h1>MAM · Catálogo de archivos</h1><p className="bms-text-muted">{loadingFiles ? 'Actualizando catálogo…' : `${total} ${total === 1 ? 'archivo' : 'archivos'} · ${month ? monthLabel(month) : 'Todos los meses'}`}</p></div>
            <div className="operations-actions">
              <button type="button" className="parrilla-primary" aria-haspopup="dialog" onClick={() => openIngest()} disabled={operationInProgress}><Upload size={16} /> Ingestar videos</button>
            </div>
          </header>
          {(!ingestOpen && (error || fileError || programError)) && <p className="operations-error" role="alert">{error || fileError || programError}</p>}
          {!ingestOpen && feedback && <p role="status">{feedback}</p>}
          <div className="mam-workspace">
          <nav className="mam-folders" aria-label="Colecciones por fecha de ingesta">
            <h2>Mes de ingesta</h2>
            <div>
              <button type="button" aria-pressed={!month} onClick={() => { setMonth(''); setPage(1); }}><LibraryBig size={15} aria-hidden="true" /> Todos los meses</button>
              {months.map(item => <button type="button" key={item.month} aria-pressed={month === item.month}
                onClick={() => { setMonth(item.month); setPage(1); }}>
                <Folder size={15} aria-hidden="true" /><span>{monthLabel(item.month)}</span><small>{item.count}</small>
              </button>)}
            </div>
          </nav>
          <div className="mam-content">
          <div className="quality-toolbar">
            <label className="bms-form-group">Buscar archivo<input type="search" maxLength={150} value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
            <label className="bms-form-group">Filtrar por programa
              <select value={program} onChange={event => { setProgram(event.target.value); setPage(1); }}>
                <option value="">Todos los programas</option>
                {programs.map(item => <option key={item.id} value={item.id}>{item.titulo}</option>)}
              </select>
            </label>
            <label className="bms-form-group">Estado técnico
              <select value={qcStatus} onChange={event => { setQcStatus(event.target.value); setPage(1); }}>
                <option value="">Todos los estados</option>
                {Object.entries(qualityLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
              </select>
            </label>
          </div>
          {files.length ? <div className="bms-table-container" aria-busy={loadingFiles}>
            <table className="bms-table mam-table">
              <thead><tr><th scope="col">Material</th><th scope="col">Vínculo</th><th scope="col">Formato</th><th scope="col">Duración</th><th scope="col">Ingesta</th><th scope="col">Control técnico</th><th scope="col">Observación</th><th scope="col">Acciones</th></tr></thead>
              <tbody>{files.map(file => <tr key={file.id}>
                <td><strong>{file.titulo}</strong><small>MAM #{file.id}</small></td>
                <td>{placement(file)}</td>
                <td>{format(file)}<small>{resolution(file.qc)}</small></td>
                <td>{duration(file)}</td>
                <td>{file.created_at ? date.format(new Date(file.created_at)) : '—'}</td>
                <td><QualityBadge qc={file.qc} />{file.qc?.checked_at && <small>{date.format(new Date(file.qc.checked_at))}</small>}</td>
                <td className="mam-note"><span>{file.qc?.rejection?.text ?? file.qc?.operator_note?.text ?? '—'}</span></td>
                <td><div className="operations-actions">
                  <button type="button" onClick={() => { setReview(file); setAnalysisError(''); }} aria-label={`Ficha de ${file.titulo}`}>Ficha</button>
                  <button type="button" onClick={() => void analyze(file)} disabled={operationInProgress} aria-label={`Verificar ${file.titulo}`}><RefreshCw size={14} /> Verificar</button>
                </div></td>
              </tr>)}</tbody>
            </table>
          </div> : <p role="status">{loadingFiles ? 'Cargando archivos…' : 'No hay archivos para los filtros seleccionados.'}</p>}
          {pages > 1 && <nav className="operations-actions mam-pagination" aria-label="Páginas del catálogo">
            <button type="button" aria-label="Página anterior" disabled={page <= 1 || loadingFiles} onClick={() => setPage(value => value - 1)}><ChevronLeft size={16} /></button>
            <small>Página {page} de {pages}</small>
            <button type="button" aria-label="Página siguiente" disabled={page >= pages || loadingFiles} onClick={() => setPage(value => value + 1)}><ChevronRight size={16} /></button>
          </nav>}
          </div>
          </div>
        </section>
        {ingestOpen && <WorkspaceDialog wide="full" title={correcting ? 'Ingestar versión corregida' : 'Ingesta de videos'}
          description={correcting ? `Material de origen: ${correcting.titulo}` : undefined} busy={Boolean(busy)} onClose={() => setIngestOpen(false)}>
          <form className="workspace-dialog-body mam-ingest" onSubmit={event => { event.preventDefault(); void upload(); }}>
            <div className="mam-ingest-workspace">
              <section className="mam-ingest-panel mam-ingest-queue" aria-label="Destino y cola de ingesta">
                <h3>Destino y cola</h3>
                {correcting && <p className="bms-text-muted">La versión corregida tendrá su propio informe. El archivo original conserva sus observaciones.</p>}
                <label className="bms-form-group">Vincular a
                  <select value={uploadProgram} required disabled={Boolean(busy)} onChange={event => setUploadProgram(event.target.value)}>
                    <option value="">Selecciona un destino</option>
                    <option value="spot">Sin programa / material para spot</option>
                    {programs.map(item => <option key={item.id} value={item.id}>{item.titulo}</option>)}
                  </select>
                </label>
                <div className="mam-ingest-drop" data-dragging={draggingFiles} data-disabled={Boolean(busy)}
                  onDragOver={event => { event.preventDefault(); if (!busy) setDraggingFiles(true); }}
                  onDragLeave={() => setDraggingFiles(false)}
                  onDrop={event => {
                    event.preventDefault();
                    setDraggingFiles(false);
                    queueFiles(Array.from(event.dataTransfer.files));
                  }}>
                  <Upload size={23} aria-hidden="true" />
                  <strong>Arrastra los videos aquí</strong>
                  <small>MP4, WebM y Ogg · Hasta 500 MB por archivo</small>
                  <input ref={fileInput} hidden type="file" aria-label="Seleccionar videos" accept="video/mp4,video/webm,video/ogg,.mp4,.webm,.ogg,.ogv"
                    multiple disabled={Boolean(busy)} onChange={event => {
                      queueFiles(Array.from(event.currentTarget.files ?? []));
                      event.currentTarget.value = '';
                    }} />
                  <button type="button" className="bms-btn-secondary" disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>Seleccionar videos</button>
                </div>
                <div className="mam-ingest-queue-heading"><h4>Archivos por procesar</h4><small>{pendingFiles.length} · {megabytes(pendingFiles.reduce((size, file) => size + file.size, 0))} MB</small></div>
                {!pendingFiles.length && <p className="mam-ingest-empty">Sin archivos en la cola.</p>}
                {pendingFiles.length > 0 && <ul className="mam-ingest-files">
                  {pendingFiles.map((file, index) => <li key={fileKey(file)}>
                    <FileVideo size={16} aria-hidden="true" />
                    <div><strong>{file.name}</strong><small>{megabytes(file.size)} MB · {busy && index === 0 ? (uploadProgress?.phase === 'qc' ? 'Verificando' : 'Subiendo') : error && index === 0 ? 'Requiere atención' : 'En espera'}</small></div>
                    <button type="button" title="Quitar de la cola" aria-label={`Quitar ${file.name}`} disabled={Boolean(busy)} onClick={() => {
                      setPendingFiles(previous => previous.filter(item => fileKey(item) !== fileKey(file)));
                      if (index === 0) setError('');
                    }}><X size={16} aria-hidden="true" /></button>
                  </li>)}
                </ul>}
                {queueWarnings.length > 0 && <ul className="operations-error mam-ingest-warnings" role="status">{queueWarnings.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}</ul>}
              </section>

              <section ref={uploadReport} className="mam-ingest-panel qc-ingest-results" aria-label="Resultados de la ingesta">
                <div className="mam-ingest-queue-heading"><h3>Control técnico</h3><small>{results.length} {results.length === 1 ? 'archivo procesado' : 'archivos procesados'}</small></div>
                {uploadProgress && <IngestProgress progress={uploadProgress} file={busy} />}
                {error && <p className="operations-error" role="alert">{error}</p>}
                {!results.length && !busy && <div className="mam-ingest-placeholder">
                  <FileVideo size={28} aria-hidden="true" />
                  <p>El informe de cada archivo aparecerá aquí al terminar la verificación.</p>
                </div>}
                {results.length > 0 && <>
                  <ul className="qc-result-list" aria-label="Archivos procesados">
                    {results.map(result => <li key={result.id}>
                      <button type="button" aria-pressed={activeUpload === result.id} onClick={() => setActiveUpload(result.id)}>
                        <span>{result.name}</span><QualityBadge qc={result.qc} />
                      </button>
                    </li>)}
                  </ul>
                  {results.filter(result => result.id === activeUpload).map(result => <div key={result.id} className="mam-ingest-report">
                    <header className="mam-ingest-queue-heading"><h4>{result.titulo}</h4><small>MAM #{result.id} · {placement(result)}</small></header>
                    <QualityReport file={result} />
                    <div className="operations-actions">
                      {result.qc?.status !== 'APROBADO_TECNICO' && result.qc?.status !== 'RECHAZADO' &&
                        <button type="button" disabled={operationInProgress} onClick={() => openApproval(result)}>Aprobar manualmente</button>}
                      {result.qc?.status !== 'RECHAZADO' && <button type="button" disabled={operationInProgress}
                        onClick={() => openNote(result.id, result.name, result.qc, true)}>Rechazar archivo</button>}
                      <button type="button" disabled={operationInProgress} onClick={() => openNote(result.id, result.name, result.qc)}>
                        <MessageSquare size={15} /> {result.qc?.operator_note ? 'Editar observación' : 'Agregar observación'}
                      </button>
                    </div>
                  </div>)}
                </>}
              </section>
            </div>
            <footer className="mam-ingest-footer">
              <small role="status">{busy ? `Procesando ${busy}` : feedback || (pendingFiles.length ? `${pendingFiles.length} en cola` : 'Selecciona los videos que deseas ingestar.')}</small>
              <div className="operations-actions">
                <button type="button" disabled={Boolean(busy)} onClick={() => setIngestOpen(false)}>{results.length ? 'Cerrar' : 'Cancelar'}</button>
                <button type="submit" className="parrilla-primary" disabled={operationInProgress || !uploadProgram || !pendingFiles.length}>
                  {uploadProgress?.phase === 'qc' ? 'Verificando…' : busy ? 'Subiendo…' : error ? 'Reintentar ingesta' : 'Ingestar y analizar'}
                </button>
              </div>
            </footer>
          </form>
        </WorkspaceDialog>}
        {review && <WorkspaceDialog wide="full" title={review.titulo} description={`Ficha técnica · MAM #${review.id} · ${placement(review)}`} busy={Boolean(analysisProgress)}
          onClose={() => setReview(null)}>
          <div className="workspace-dialog-body qc-review">
            <div className="operations-actions qc-review-toolbar">
              {review.qc?.status !== 'APROBADO_TECNICO' && review.qc?.status !== 'RECHAZADO' &&
                <button type="button" disabled={operationInProgress} onClick={() => openApproval(review)}>Aprobar manualmente</button>}
              <button type="button" disabled={operationInProgress} onClick={() => void analyze(review)}><RefreshCw size={15} /> {review.qc?.checked_at ? 'Volver a verificar' : 'Verificar'}</button>
              <button type="button" disabled={operationInProgress} onClick={() => openNote(review.id, review.titulo, review.qc)}>
                <MessageSquare size={15} /> {review.qc?.operator_note ? 'Editar observación' : 'Agregar observación'}
              </button>
              <button type="button" disabled={operationInProgress} onClick={() => {
                setLinkProgram(String(review.programa?.id ?? ''));
                setLinkError('');
                setLinkFile(review);
              }}>Cambiar programa</button>
              {review.qc?.status !== 'RECHAZADO' && <button type="button" disabled={operationInProgress}
                onClick={() => openNote(review.id, review.titulo, review.qc, true)}>Rechazar archivo</button>}
              {(review.qc?.status === 'OBSERVADO' || review.qc?.status === 'RECHAZADO') && <button type="button" disabled={operationInProgress} onClick={() => {
                setReview(null);
                openIngest(review);
              }}><Upload size={15} /> Ingestar versión corregida</button>}
            </div>
            {analysisProgress?.id === review.id && <QualityProgress percent={analysisProgress.progress.percent} title={analysisMessages[analysisProgress.progress.stage]} message="Analizando el archivo." />}
            {analysisError && <p className="operations-error" role="alert">{analysisError}</p>}
            <div className="qc-review-layout">
              <section className="qc-file-monitor" aria-label="Vista previa">
                <div><h3>Vista previa</h3><small>{format(review)} · {resolution(review.qc)} · {duration(review)}</small></div>
                <video className="workspace-video" controls playsInline src={catalogVideoUrl(review.ruta)} preload="metadata" aria-label={`Vista previa de ${review.titulo}`} />
                <a href={catalogVideoUrl(review.ruta)} target="_blank" rel="noreferrer">Abrir archivo</a>
              </section>
              <QualityReport file={review} />
            </div>
          </div>
        </WorkspaceDialog>}
        {approval && <WorkspaceDialog wide title="Aprobar video manualmente" description={approval.titulo} busy={approvalSaving} onClose={() => setApproval(null)}>
          <form className="workspace-dialog-body" onSubmit={event => { event.preventDefault(); void approve(); }}>
            <video className="workspace-video" src={catalogVideoUrl(approval.ruta)} controls playsInline preload="metadata"
              onLoadedMetadata={({ currentTarget }) => {
                const seconds = currentTarget.duration;
                if (Number.isFinite(seconds) && seconds > 0 && seconds <= 86400) {
                  setApprovalDuration(previous => previous || String(Math.max(1, Math.round(seconds * 1000)) / 1000));
                }
              }} />
            <label className="bms-form-group">Duración del video en segundos
              <input required type="number" min="0.001" max="86400" step="0.001" value={approvalDuration}
                disabled={approvalSaving} onChange={event => setApprovalDuration(event.target.value)} />
            </label>
            {approvalError && <p role="alert" className="operations-error">{approvalError}</p>}
            <div className="operations-actions">
              <button type="submit" className="parrilla-primary" disabled={approvalSaving}>Confirmar aprobación</button>
            </div>
          </form>
        </WorkspaceDialog>}
        {noteTarget && <WorkspaceDialog title={noteTarget.reject ? 'Rechazar archivo' : 'Observación de control técnico'} description={noteTarget.title} busy={noteSaving} onClose={() => setNoteTarget(null)}>
          <form className="workspace-dialog-body quality-ingest" onSubmit={event => { event.preventDefault(); void saveNote(); }}>
            <label className="bms-form-group">{noteTarget.reject ? 'Motivo del rechazo' : 'Observación'}
              <textarea className="quality-note-input" rows={5} value={noteText} maxLength={2000} required={noteTarget.reject} disabled={noteSaving} autoFocus
                onChange={event => setNoteText(event.target.value)} placeholder="Ej. Solicitar una nueva exportación en MP4 con video H.264." />
            </label>
            <small>{noteTarget.reject ? 'El archivo quedará en cuarentena en el MAM y se bloqueará para parrilla y pautas. Puedes ingestar una versión corregida desde su ficha.' : 'La observación queda en el catálogo y se conserva al volver a verificar. El resultado técnico sigue visible por separado.'}</small>
            {noteError && <p className="operations-error" role="alert">{noteError}</p>}
            <div className="operations-actions">
              <button className="parrilla-primary" type="submit" disabled={noteSaving || (noteTarget.reject ? !noteText.trim() : noteText.trim() === (noteTarget.qc?.operator_note?.text ?? ''))}>
                {noteSaving ? 'Guardando…' : noteTarget.reject ? 'Confirmar rechazo' : noteText.trim() ? 'Guardar observación' : 'Quitar observación'}
              </button>
            </div>
          </form>
        </WorkspaceDialog>}
        {linkFile && <WorkspaceDialog title="Vínculo con programa" description={linkFile.titulo} busy={linkSaving} onClose={() => setLinkFile(null)}>
          <form className="workspace-dialog-body quality-ingest" onSubmit={event => { event.preventDefault(); void saveLink(); }}>
            <label className="bms-form-group">Programa
              <select value={linkProgram} disabled={linkSaving} onChange={event => setLinkProgram(event.target.value)}>
                <option value="">Sin programa (conservar en MAM)</option>
                {programs.map(item => <option key={item.id} value={item.id}>{item.titulo}</option>)}
              </select>
            </label>
            <small>El video sigue disponible en MAM. Los bloques ya guardados conservan su archivo.</small>
            {linkError && <p className="operations-error" role="alert">{linkError}</p>}
            <div className="operations-actions">
              <button type="submit" className="parrilla-primary" disabled={linkSaving || linkProgram === (linkFile.programa ? String(linkFile.programa.id) : '')}>
                {linkSaving ? 'Guardando…' : linkProgram ? 'Guardar vínculo' : 'Desvincular'}
              </button>
            </div>
          </form>
        </WorkspaceDialog>}
      </div>
    </div>
  );
}
