import { useToast } from '../../context/ToastContext';
import { useEffect, useRef, useState } from 'react';
import { MessageSquare, RefreshCw, Upload } from 'lucide-react';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { bmsApi } from '../../services/bmsApi';
import { requestJson } from '../../services/api/client';
import { type AnalysisProgress, type UploadProgress, mediaHeaders, qualityLabels, reanalyzeCatalogVideo, uploadCatalogVideo, type MediaQuality } from '../../services/parrillaMedia';
import { mediaDuration } from '../Common/MediaDetails';

interface QualityFile {
  id: number;
  titulo: string;
  ruta: string;
  duracion_ms: number;
  qc: MediaQuality | null;
  programa: { id: number; titulo: string } | null;
  spots: { id: number; titulo_spot: string }[];
}

type UploadResult = QualityFile & { name: string };

const megabytes = (value: number) => (value / 1_000_000).toFixed(2);
const metric = (value?: number | string | null) =>
  value && Number(value) > 0 ? `${(Number(value) / 1_000_000).toFixed(2)} Mbps` : '—';
const date = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', dateStyle: 'short', timeStyle: 'short' });
const resolution = (qc?: MediaQuality | null) => qc?.video?.width && qc.video.height ? `${qc.video.width} × ${qc.video.height}` : '—';
const duration = (file: QualityFile) => {
  const ms = file.qc?.duration_ms || file.duracion_ms;
  return ms > 0 ? mediaDuration(ms) : '—';
};
const format = (file: QualityFile) => (file.qc?.extension || file.ruta.split('.').at(-1))?.toUpperCase() || '—';
const placement = (file: QualityFile) => file.programa?.titulo ?? (file.spots.map(spot => spot.titulo_spot).join(', ') || 'Sin vincular');

function QualityBadge({ qc }: { qc?: MediaQuality | null }) {
  return <span className="audit-status" data-state={qc?.status === 'APROBADO_TECNICO' ? 'EMITIDO_CORRECTO' : qc?.status === 'OBSERVADO' ? 'FALLA_TECNICA' : undefined}>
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
      {qc?.status === 'APROBADO_TECNICO' && !qc.issues?.length && <p>El control automático no reportó fallas.</p>}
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

function QualityFindings({ qc }: { qc?: MediaQuality | null }) {
  const note = qc?.operator_note;
  return (
    <div className="quality-findings">
      {qc?.status === 'OBSERVADO' && <small><strong>Bloqueado para Parrilla.</strong> Corrige el archivo de origen e ingesta la versión corregida.</small>}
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
  const [program, setProgram] = useState('');
  const [uploadProgram, setUploadProgram] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [query, setQuery] = useState('');
  const [qcStatus, setQcStatus] = useState('');
  const [correcting, setCorrecting] = useState<QualityFile | null>(null);
  const [noteTarget, setNoteTarget] = useState<{ id: number; title: string; qc?: MediaQuality | null } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);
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
    if (ingestOpen && !busy && results.length) uploadReport.current?.scrollIntoView({ block: 'start' });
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
      const params = new URLSearchParams();
      if (program) params.set('program_id', program);
      if (query.trim()) params.set('q', query.trim());
      if (qcStatus) params.set('qc_status', qcStatus);
      requestJson<QualityFile[]>(`/api/parrilla/qc?${params}`, { headers: mediaHeaders(), signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) { setFiles(data); setFileError(''); } })
        .catch(err => { if (!controller.signal.aborted) setFileError(err.message); })
        .finally(() => { if (!controller.signal.aborted) setLoadingFiles(false); });
    }, 160);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [program, query, qcStatus, revision]);

  const openIngest = (file: QualityFile | null = null) => {
    setCorrecting(file);
    setUploadProgram(file ? String(file.programa?.id ?? 'spot') : program);
    setPendingFiles([]);
    setResults([]);
    setActiveUpload(null);
    setFeedback('');
    setError('');
    setIngestOpen(true);
  };

  const openNote = (id: number, title: string, qc?: MediaQuality | null) => {
    setNoteTarget({ id, title, qc });
    setNoteText(qc?.operator_note?.text ?? '');
    setNoteError('');
  };

  const saveNote = async () => {
    if (!noteTarget || noteSaving) return;
    setNoteSaving(true);
    setNoteError('');
    try {
      const updated = await requestJson<QualityFile>(`/api/parrilla/qc/${noteTarget.id}/observacion`, {
        method: 'PATCH',
        headers: { ...mediaHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ observacion: noteText.trim() }),
      });
      setFiles(previous => previous.map(file => file.id === updated.id ? updated : file));
      setResults(previous => previous.map(result => result.id === updated.id ? { ...result, ...updated } : result));
      setReview(previous => previous?.id === updated.id ? updated : previous);
      notify(`Observación ${noteText.trim() ? 'guardada' : 'retirada'} para «${noteTarget.title}».`);
      if (!ingestOpen) setFeedback(`Observación actualizada para «${noteTarget.title}».`);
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
      const updated = await requestJson<QualityFile>(`/api/parrilla/archivos/${linkFile.id}/programa`, {
        method: 'PUT',
        headers: { ...mediaHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ program_id: linkProgram ? Number(linkProgram) : null }),
      });
      setFiles(previous => previous.flatMap(file => file.id !== updated.id ? [file]
        : !program || String(updated.programa?.id) === program ? [updated] : []));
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
            <div><h1>MAM · Catálogo de archivos</h1><p className="bms-text-muted">{loadingFiles ? 'Actualizando catálogo…' : `${files.length} archivos en la vista`}</p></div>
            <div className="operations-actions">
              <button type="button" className="parrilla-primary" aria-haspopup="dialog" onClick={() => openIngest()} disabled={operationInProgress}><Upload size={16} /> Ingestar videos</button>
            </div>
          </header>
          {(!ingestOpen && (error || fileError || programError)) && <p className="operations-error" role="alert">{error || fileError || programError}</p>}
          {!ingestOpen && feedback && <p role="status">{feedback}</p>}
          <div className="quality-toolbar">
            <label className="bms-form-group">Buscar archivo<input type="search" maxLength={150} value={query} onChange={event => setQuery(event.target.value)} /></label>
            <label className="bms-form-group">Filtrar por programa
              <select value={program} onChange={event => setProgram(event.target.value)}>
                <option value="">Todos los programas</option>
                {programs.map(item => <option key={item.id} value={item.id}>{item.titulo}</option>)}
              </select>
            </label>
            <label className="bms-form-group">Estado técnico
              <select value={qcStatus} onChange={event => setQcStatus(event.target.value)}>
                <option value="">Todos los estados</option>
                {Object.entries(qualityLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
              </select>
            </label>
          </div>
          {files.length ? <div className="bms-table-container" aria-busy={loadingFiles}>
            <table className="bms-table mam-table">
              <thead><tr><th scope="col">Material</th><th scope="col">Vínculo</th><th scope="col">Formato</th><th scope="col">Duración</th><th scope="col">Control técnico</th><th scope="col">Observación</th><th scope="col">Acciones</th></tr></thead>
              <tbody>{files.map(file => <tr key={file.id}>
                <td><strong>{file.titulo}</strong><small>MAM #{file.id}</small></td>
                <td>{placement(file)}</td>
                <td>{format(file)}<small>{resolution(file.qc)}</small></td>
                <td>{duration(file)}</td>
                <td><QualityBadge qc={file.qc} />{file.qc?.checked_at && <small>{date.format(new Date(file.qc.checked_at))}</small>}</td>
                <td className="mam-note"><span>{file.qc?.operator_note?.text ?? '—'}</span></td>
                <td><div className="operations-actions">
                  <button type="button" onClick={() => { setReview(file); setAnalysisError(''); }} aria-label={`Ficha de ${file.titulo}`}>Ficha</button>
                  <button type="button" onClick={() => void analyze(file)} disabled={operationInProgress} aria-label={`Verificar ${file.titulo}`}><RefreshCw size={14} /> Verificar</button>
                </div></td>
              </tr>)}</tbody>
            </table>
          </div> : <p role="status">{loadingFiles ? 'Cargando archivos…' : 'No hay archivos para los filtros seleccionados.'}</p>}
        </section>
        {ingestOpen && <WorkspaceDialog wide title={correcting ? 'Ingestar versión corregida' : 'Ingesta de videos'} description={correcting ? correcting.titulo : 'Elige el destino y los archivos. El sistema los verifica al guardarlos.'} busy={Boolean(busy)} onClose={() => setIngestOpen(false)}>
          <form className="workspace-dialog-body quality-ingest" onSubmit={event => { event.preventDefault(); void upload(); }}>
            {correcting && <div className="quality-findings">
              <small>La versión corregida se guardará como otro archivo y pasará por control técnico. El original conserva sus observaciones.</small>
              {correcting.spots.length > 0 && <small>Cuando el archivo apruebe, Programación puede vincularlo desde Spots publicitarios.</small>}
            </div>}
            <label className="bms-form-group">Destino
              <select value={uploadProgram} required disabled={Boolean(busy)} onChange={event => setUploadProgram(event.target.value)}>
                <option value="">Selecciona un destino</option>
                <option value="spot">Spot (sin programa)</option>
                {programs.map(item => <option key={item.id} value={item.id}>{item.titulo}</option>)}
              </select>
            </label>
            {!programs.length && <p>Registra el programa en Programas para poder asociarle videos.</p>}
            <label className="operations-upload"><Upload size={16} /> Seleccionar videos
              <input type="file" aria-label="Seleccionar videos" accept="video/mp4,video/webm,video/ogg,.ogv" multiple disabled={Boolean(busy)} onChange={event => {
                const selected = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (selected.length) setPendingFiles(selected);
              }} />
            </label>
            <small>Formatos para playout web: MP4, WebM y Ogg.</small>
            <div className="operations-actions"><button type="submit" className="parrilla-primary" disabled={Boolean(busy) || !uploadProgram || !pendingFiles.length}>
              {uploadProgress?.phase === 'qc' ? 'Revisando video…' : busy ? 'Subiendo video…' : 'Ingestar y analizar'}
            </button></div>
            {uploadProgress?.phase === 'upload' && <QualityProgress title="Subiendo video" percent={uploadProgress.percent} message={busy} />}
            {uploadProgress?.phase === 'qc' && <QualityProgress title="Revisando el video" percent={null} message={`Subida completa (100%). Revisando: ${busy}`} />}
            {pendingFiles.length > 0 && !busy && <ul>{pendingFiles.map((file, index) => <li key={`${file.name}-${index}`}>{file.name}</li>)}</ul>}
            {!busy && feedback && <p role="status">{feedback}</p>}
            {results.length > 0 && <section ref={uploadReport} className="qc-ingest-results" aria-label="Resultados de la ingesta">
              <h3>Informe de ingesta</h3>
              <ul className="qc-result-list">
                {results.map(result => <li key={result.id}>
                  <button type="button" aria-pressed={activeUpload === result.id} onClick={() => setActiveUpload(result.id)}>
                    <span>{result.name}</span><QualityBadge qc={result.qc} />
                  </button>
                </li>)}
              </ul>
              {results.filter(result => result.id === activeUpload).map(result => <div key={result.id}>
                <QualityReport file={result} />
                <div className="operations-actions">
                  <button type="button" disabled={operationInProgress} onClick={() => openNote(result.id, result.name, result.qc)}>
                    <MessageSquare size={15} /> {result.qc?.operator_note ? 'Editar observación' : 'Agregar observación'}
                  </button>
                </div>
              </div>)}
            </section>}
            {error && <p className="operations-error" role="alert">{error}</p>}
          </form>
        </WorkspaceDialog>}
        {review && <WorkspaceDialog wide title={review.titulo} description={`MAM #${review.id} · ${placement(review)}`} busy={Boolean(analysisProgress)}
          onClose={() => setReview(null)}>
          <div className="workspace-dialog-body qc-review">
            <div className="operations-actions">
              <button type="button" disabled={operationInProgress} onClick={() => void analyze(review)}><RefreshCw size={15} /> {review.qc?.checked_at ? 'Volver a verificar' : 'Verificar'}</button>
              <button type="button" disabled={operationInProgress} onClick={() => openNote(review.id, review.titulo, review.qc)}>
                <MessageSquare size={15} /> {review.qc?.operator_note ? 'Editar observación' : 'Agregar observación'}
              </button>
              <button type="button" disabled={operationInProgress} onClick={() => {
                setLinkProgram(String(review.programa?.id ?? ''));
                setLinkError('');
                setLinkFile(review);
              }}>Cambiar programa</button>
              {review.qc?.status === 'OBSERVADO' && <button type="button" disabled={operationInProgress} onClick={() => {
                setReview(null);
                openIngest(review);
              }}><Upload size={15} /> Ingestar versión corregida</button>}
            </div>
            {analysisProgress?.id === review.id && <QualityProgress percent={analysisProgress.progress.percent} title={analysisMessages[analysisProgress.progress.stage]} message="Analizando el archivo." />}
            {analysisError && <p className="operations-error" role="alert">{analysisError}</p>}
            <QualityReport file={review} />
            <details className="qc-file-preview">
              <summary>Vista previa y archivo</summary>
              <video className="workspace-video" controls playsInline src={review.ruta} preload="none" />
              <a href={review.ruta} target="_blank" rel="noreferrer">Abrir archivo</a>
            </details>
          </div>
        </WorkspaceDialog>}
        {noteTarget && <WorkspaceDialog title="Observación de control técnico" description={noteTarget.title} busy={noteSaving} onClose={() => setNoteTarget(null)}>
          <form className="workspace-dialog-body quality-ingest" onSubmit={event => { event.preventDefault(); void saveNote(); }}>
            <label className="bms-form-group">Observación
              <textarea className="quality-note-input" rows={5} value={noteText} maxLength={2000} disabled={noteSaving} autoFocus
                onChange={event => setNoteText(event.target.value)} placeholder="Ej. Solicitar una nueva exportación en MP4 con video H.264." />
            </label>
            <small>La observación queda en el catálogo y se conserva al volver a verificar. El resultado técnico sigue visible por separado.</small>
            {noteError && <p className="operations-error" role="alert">{noteError}</p>}
            <div className="operations-actions">
              <button className="parrilla-primary" type="submit" disabled={noteSaving || noteText.trim() === (noteTarget.qc?.operator_note?.text ?? '')}>
                {noteSaving ? 'Guardando…' : noteText.trim() ? 'Guardar observación' : 'Quitar observación'}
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
