import { useEffect, useState } from 'react';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { MediaDetails, mediaDuration } from '../Common/MediaDetails';
import { requestJson } from '../../services/api/client';
import { mediaHeaders, qualityLabels, type CatalogFile } from '../../services/parrillaMedia';

export function ProgramMediaDialog({ program, onClose }: { program: { id: number; titulo: string }; onClose: () => void }) {
  const [files, setFiles] = useState<CatalogFile[] | null>(null);
  const [preview, setPreview] = useState<CatalogFile | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    requestJson<CatalogFile[]>(`/api/parrilla/archivos?program_id=${program.id}`, { headers: mediaHeaders(), signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setFiles(data); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [program.id]);

  return (
    <WorkspaceDialog wide title={`Archivos de ${program.titulo}`} onClose={onClose}>
      <div className="workspace-dialog-body">
        {error ? <p className="operations-error" role="alert">{error}</p> : files === null ? <p role="status">Cargando archivos…</p> : !files.length ? <p>Contenidos todavía no ha asociado archivos a este programa.</p> : (
          <div className="bms-table-container"><table className="bms-table">
            <thead><tr><th scope="col">Material</th><th scope="col">Duración</th><th scope="col">Estado técnico</th><th scope="col">Observación</th><th scope="col">Acciones</th></tr></thead>
            <tbody>{files.map(file => <tr key={file.id}>
              <td><strong>{file.titulo}</strong><small>{file.origen}</small></td>
              <td>{file.duracion_ms > 0 ? mediaDuration(file.duracion_ms) : '—'}</td>
              <td>{file.qc ? qualityLabels[file.qc.status] : file.estado_mam ?? 'Sin análisis'}</td>
              <td className="mam-note"><span>{file.qc?.operator_note?.text ?? file.nota_qc ?? '—'}</span></td>
              <td><button type="button" className="bms-btn-secondary" aria-label={`Ficha de ${file.titulo}`} onClick={() => setPreview(file)}>Ficha</button></td>
            </tr>)}</tbody>
          </table></div>
        )}
      </div>
      {preview && <WorkspaceDialog title={preview.titulo} onClose={() => setPreview(null)}>
        <div className="workspace-dialog-body qc-review">
          <MediaDetails file={preview} />
          {/^(?:https?:\/\/|\/(?!\/))/i.test(preview.ruta ?? '') && <video className="workspace-video" src={preview.ruta} controls playsInline preload="none" />}
        </div>
      </WorkspaceDialog>}
    </WorkspaceDialog>
  );
}
