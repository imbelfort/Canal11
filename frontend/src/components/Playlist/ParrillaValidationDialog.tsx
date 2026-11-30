import { useEffect, useState } from 'react';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { BASE_URL, requestJson } from '../../services/api/client';
import { mediaHeaders } from '../../services/parrillaMedia';
import { useToast } from '../../context/ToastContext';

interface ValidationResult {
  has_schedule?: boolean;
  date?: string | null;
  pending: number;
  errors: string[];
  warnings: string[];
}

export function ParrillaValidationDialog({ onClose, onOpenAudit }: { onClose: () => void; onOpenAudit: () => void }) {
  const notify = useToast();
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    requestJson<ValidationResult>(`${BASE_URL}/parrilla/validacion`, { headers: mediaHeaders(), signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setResult(data);
        const errors = data.errors.length;
        const warnings = data.warnings.length;
        const findings = errors + warnings;
        const message = data.has_schedule === false ? 'Todavía no hay una parrilla de hoy.'
          : findings ? `Parrilla revisada · ${errors} ${errors === 1 ? 'error' : 'errores'} y ${warnings} ${warnings === 1 ? 'aviso' : 'avisos'}.`
          : !data.pending ? 'No hay emisiones pendientes.' : 'Parrilla revisada sin hallazgos.';
        notify(message, findings ? 'warning' : data.pending ? 'success' : 'info');
      })
      .catch(err => { if (!controller.signal.aborted) { setError(err.message); notify(err.message, 'error'); } });
    return () => controller.abort();
  }, [notify, revision]);

  return (
    <WorkspaceDialog wide title="Validación previa a la salida" description="Comprueba que los archivos del MAM estén en disco y que los bloques pendientes tengan duración válida y horarios compatibles." onClose={onClose}>
      <div className="workspace-dialog-body parrilla-validation">
        {error && <p className="operations-error" role="alert">{error}</p>}
        {!result && !error && <p role="status">Revisando la Parrilla…</p>}
        {result && <>
          {result.date && <p>Parrilla del {result.date.split('-').reverse().join('/')} · Hora de Bolivia</p>}
          <p role="status"><strong>{result.has_schedule === false ? 'Todavía no hay una parrilla para hoy.' : result.errors.length
            ? 'Hay problemas que debes corregir.' : result.warnings.length ? 'La parrilla tiene avisos.'
              : !result.pending ? 'No hay emisiones pendientes.' : 'Los bloques pendientes pasaron la revisión.'}</strong> {result.pending} elementos pendientes.</p>
          {result.errors.length > 0 && <>
            <h3>Errores que bloquean la aprobación y publicación</h3><ul>{result.errors.map((item, index) => <li key={index}>{item}</li>)}</ul>
          </>}
          {result.warnings.length > 0 && <>
            <h3>Avisos</h3><ul>{result.warnings.map((item, index) => <li key={index}>{item}</li>)}</ul>
          </>}
        </>}
        <div className="operations-panel">
          <h3>Resultado de la emisión</h3>
          <p>La Bitácora As-Run compara la hora prevista con la real y muestra los resultados registrados, incluidas las fallas.</p>
          <div className="operations-actions"><button type="button" onClick={onOpenAudit}>Abrir Bitácora</button></div>
        </div>
        {(result || error) && <div className="operations-actions">
          <button type="button" onClick={() => { setResult(null); setError(''); setRevision(value => value + 1); }}>Volver a validar</button>
        </div>}
      </div>
    </WorkspaceDialog>
  );
}
