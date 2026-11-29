import { useToast } from '../../context/ToastContext';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { bmsApi } from '../../services/bmsApi';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { DemoQr } from '../Common/DemoQr';
import { Plus } from 'lucide-react';

export interface BillingContact {
  razon_social: string;
  telefono?: string | null;
  email?: string | null;
}

export interface Cobro {
  id: number;
  transaccion_id: string;
  monto: number;
  moneda: string;
  concepto: string;
  fecha_transaccion?: string;
  metodo_pago: string;
  estado: string;
  qr_imagen?: string | null;
  qr_cadena?: string | null;
  datos_adicionales?: { checkout_url?: string };
  cliente?: BillingContact;
  spot?: { titulo_spot: string };
}

interface SpotCobro {
  id: number;
  id_cliente: number;
  titulo_spot: string;
  estado: string;
  cliente?: BillingContact & { estado: string };
}

export const formatAmount = (amount: number, currency: string) =>
  new Intl.NumberFormat('es-BO', { style: 'currency', currency, currencyDisplay: 'code' }).format(amount);

const methodName = (method: string) => method === 'STRIPE' ? 'Stripe' : method === 'QR_SIMULADO' ? 'QR simulado' : 'PagoFácil QR';
const actionLabel = (method: string) => method === 'QR_SIMULADO' ? 'Marcar como pagado' : 'Verificar pago';

export function whatsappNumber(value?: string | null) {
  const digits = value?.replace(/[^0-9]/g, '').replace(/^00/, '') ?? '';
  if (digits.length === 8) return `591${digits}`;
  return /^[1-9]\d{8,14}$/.test(digits) ? digits : '';
}

export function PaymentDelivery({ payment }: { payment: Cobro }) {
  const notify = useToast();
  const checkoutUrl = payment.datos_adicionales?.checkout_url;
  const qr = payment.metodo_pago === 'QR_PAGOFACIL' ? payment.qr_imagen : null;
  if (!canSharePayment(payment)) return null;

  const client = payment.cliente;
  const phone = whatsappNumber(client?.telefono);
  const email = client?.email?.trim();
  const subject = 'Canal 11 · Cobro publicitario';
  const message = [
    client?.razon_social ? `Hola, ${client.razon_social}:` : 'Hola:',
    `Canal 11 · ${payment.concepto}`,
    `Importe: ${formatAmount(payment.monto, payment.moneda)}`,
    checkoutUrl ? `Paga aquí: ${checkoutUrl}` : 'Adjuntamos el código QR para el pago.',
    `Referencia: ${payment.transaccion_id}`,
  ].join('\n');

  return <section className="payment-delivery">
    <h3>Compartir con el cliente</h3>
    {qr && <p className="bms-text-muted">Descarga el QR y adjúntalo al mensaje antes de enviarlo.</p>}
    <div className="operations-actions">
      {checkoutUrl && <button type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(checkoutUrl);
          notify('Enlace copiado.');
        } catch {
          notify('Copia el enlace desde el campo visible.', 'warning');
        }
      }}>Copiar enlace</button>}
      {qr && <a className="bms-btn-secondary" href={qr} download={`qr-${payment.transaccion_id}.png`} target="_blank" rel="noreferrer">Descargar QR</a>}
      {phone && <a className="bms-btn-secondary" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
      {email && <a className="bms-btn-secondary" href={`mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`}>Correo</a>}
    </div>
    {checkoutUrl && <label className="bms-form-group">Enlace de cobro<input readOnly value={checkoutUrl} onFocus={event => event.currentTarget.select()} /></label>}
    {(!phone || !email) && <p className="bms-text-muted">{!phone && !email ? 'El cliente no tiene teléfono ni correo para compartir el cobro.' : !phone ? 'El cliente no tiene un número válido para WhatsApp.' : 'El cliente no tiene correo registrado.'}</p>}
  </section>;
}

export function canSharePayment(payment: Cobro) {
  return payment.estado === 'PENDIENTE' &&
    Boolean(payment.datos_adicionales?.checkout_url || (payment.metodo_pago === 'QR_PAGOFACIL' && payment.qr_imagen));
}

export function CobrosPublicitarios({ initialClientId }: { initialClientId?: number }) {
  const notify = useToast();
  const [payments, setPayments] = useState<Cobro[]>([]);
  const [spots, setSpots] = useState<SpotCobro[]>([]);
  const [method, setMethod] = useState('QR');
  const [spotId, setSpotId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [delivery, setDelivery] = useState<Cobro | null>(null);
  const [creationOpen, setCreationOpen] = useState(Boolean(initialClientId));
  const [clientFilter, setClientFilter] = useState(initialClientId);
  const retry = useRef<{ fingerprint: string; id: string } | null>(null);
  const selected = spots.find(spot => String(spot.id) === spotId);
  const availableSpots = clientFilter ? spots.filter(spot => spot.id_cliente === clientFilter) : spots;

  useEffect(() => {
    let active = true;
    Promise.all([bmsApi.getPagos(), bmsApi.getSpots()])
      .then(([rows, items]) => {
        if (active) {
          setPayments(rows);
          setSpots(items.filter(spot => spot.estado === 'ACTIVO' && spot.cliente?.estado === 'ACTIVO'));
        }
      })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || busy) return;
    const fields = new FormData(event.currentTarget);
    const concept = String(fields.get('concept')).trim();
    if (!concept) return;
    setError('');
    setBusy(true);
    try {
      let created: Cobro;
      if (method === 'STRIPE') {
        const amount = String(fields.get('amount'));
        const currency = fields.get('currency') === 'BOB' ? 'BOB' : 'USD';
        const fingerprint = JSON.stringify([selected.id, concept, amount, currency]);
        if (retry.current?.fingerprint !== fingerprint) {
          const bytes = crypto.getRandomValues(new Uint8Array(16));
          retry.current = { fingerprint, id: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') };
        }
        const { pago } = await bmsApi.generarStripeCheckout({
          id_spot: selected.id, concepto: concept, request_id: retry.current.id, monto: amount, moneda: currency,
        });
        retry.current = null;
        created = pago;
      } else {
        const amount = Number(fields.get('amount'));
        const qr = await bmsApi.generarPagoQr({ id_cliente: selected.id_cliente, id_spot: selected.id, monto: amount, concepto: concept });
        created = qr.pago;
        notify(qr.pago.metodo_pago === 'QR_SIMULADO' ? 'QR simulado generado.' : 'QR de cobro generado.');
      }
      if (method === 'STRIPE') notify('Enlace de pago generado.');
      const payment = { ...created, cliente: selected.cliente, spot: { titulo_spot: selected.titulo_spot } };
      setPayments(previous => [payment, ...previous.filter(item => item.id !== payment.id)]);
      setCreationOpen(false);
      setDelivery(payment);
    } catch (err) {
      setError((err as Error).message);
      notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const verify = async (payment: Cobro) => {
    const reference = payment.transaccion_id;
    const simulated = payment.metodo_pago === 'QR_SIMULADO';
    setBusy(true);
    setError('');
    try {
      const { pago } = await (simulated ? bmsApi.marcarQrSimuladoPagado(reference) : bmsApi.confirmarPago(reference));
      setPayments(previous => previous.map(item => item.transaccion_id === reference ? { ...item, ...pago } : item));
      setDelivery(previous => previous?.transaccion_id === reference ? { ...previous, estado: pago.estado } : previous);
      notify(simulated ? 'QR simulado marcado como pagado.' : pago.estado === 'PAGADO'
        ? 'La pasarela confirmó el pago.' : `Estado del cobro: ${pago.estado}.`, pago.estado === 'PAGADO' ? 'success' : 'info');
    } catch (err) {
      setError((err as Error).message);
      notify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {creationOpen && <WorkspaceDialog title="Nuevo cobro publicitario" busy={busy} onClose={() => setCreationOpen(false)}>
        <form className="workspace-dialog-body registration-form" onSubmit={submit}>
          <fieldset className="registration-fields" disabled={busy}>
            <legend>Datos del cobro</legend>
            <label className="bms-form-group registration-full">Spot y cliente
              <select required value={spotId} onChange={event => setSpotId(event.target.value)}>
                <option value="">Selecciona un spot</option>
                {availableSpots.map(spot => <option key={spot.id} value={spot.id}>{spot.titulo_spot} · {spot.cliente?.razon_social}</option>)}
              </select>
            </label>
            <label className="bms-form-group">Método de pago
              <select value={method} onChange={event => setMethod(event.target.value)}>
                <option value="QR">QR (BOB)</option>
                <option value="STRIPE">Enlace de cobro Stripe</option>
              </select>
            </label>
            <label className="bms-form-group registration-full">Concepto acordado<input name="concept" required maxLength={255} placeholder="Ej. Paquete de 30 pases" /></label>
            {method === 'STRIPE' && <label className="bms-form-group">Moneda
              <select name="currency"><option value="USD">USD</option><option value="BOB">BOB</option></select>
            </label>}
            <label className="bms-form-group">Monto acordado{method === 'QR' ? ' (BOB)' : ''}
              <input name="amount" type="number" min={method === 'QR' ? '0.10' : '0.50'} step="0.01" max="99999999.99" required />
            </label>
          </fieldset>
          {!availableSpots.length && <p className="bms-text-muted">Se necesita un spot y un cliente activos para generar el cobro.</p>}
          {error && <p role="alert" className="operations-error">{error}</p>}
          <div className="registration-actions">
            <button type="button" className="bms-btn-secondary" disabled={busy} onClick={() => setCreationOpen(false)}>Cancelar</button>
            <button type="submit" className="bms-btn-primary" disabled={busy || !selected}>{busy ? 'Procesando…' : method === 'QR' ? 'Generar QR' : 'Generar enlace Stripe'}</button>
          </div>
        </form>
      </WorkspaceDialog>}
      <section className="bms-card">
        <header className="program-catalog-header">
          <h2>Historial de cobros</h2>
          <button type="button" className="bms-btn-primary" aria-haspopup="dialog" disabled={busy} onClick={() => {
            setClientFilter(undefined); setSpotId(''); setMethod('QR'); setError(''); retry.current = null; setCreationOpen(true);
          }}><Plus size={15} /> Nuevo cobro</button>
        </header>
        {!creationOpen && !delivery && error && <p role="alert" className="operations-error">{error}</p>}
        {!payments.length && <p className="bms-text-muted">No hay cobros registrados.</p>}
        <div className="bms-table-container"><table className="bms-table">
          <thead><tr><th>Cliente y spot</th><th>Concepto</th><th>Método</th><th>Importe</th><th>Estado</th><th>Referencia</th><th>Acciones</th></tr></thead>
          <tbody>{payments.map(payment => <tr key={payment.id}>
            <td><strong>{payment.cliente?.razon_social}</strong><small>{payment.spot?.titulo_spot}</small></td>
            <td>{payment.concepto}</td>
            <td>{methodName(payment.metodo_pago)}</td>
            <td>{formatAmount(payment.monto, payment.moneda)}</td>
            <td>{payment.estado}</td>
            <td className="mam-note"><span title={payment.transaccion_id}>{payment.transaccion_id}</span>{payment.fecha_transaccion && <small>{payment.fecha_transaccion}</small>}</td>
            <td>{payment.estado === 'PENDIENTE' && <div className="operations-actions">
              {(payment.qr_imagen || payment.qr_cadena || payment.datos_adicionales?.checkout_url) && <button type="button" disabled={busy} onClick={() => { setError(''); setDelivery(payment); }}>Ver cobro</button>}
              <button type="button" disabled={busy} onClick={() => void verify(payment)}>{actionLabel(payment.metodo_pago)}</button>
            </div>}</td>
          </tr>)}</tbody>
        </table></div>
      </section>
      {delivery && <WorkspaceDialog title={delivery.metodo_pago === 'STRIPE' ? 'Enlace de pago Stripe' : methodName(delivery.metodo_pago)} description={delivery.concepto} busy={busy} onClose={() => setDelivery(null)}>
        <div className="workspace-dialog-body quality-ingest">
          <strong>{formatAmount(delivery.monto, delivery.moneda)} · {delivery.estado}</strong>
          {delivery.qr_imagen && <img src={delivery.qr_imagen} alt="QR para pagar en PagoFácil" width={200} height={200} />}
          {delivery.metodo_pago === 'QR_SIMULADO' && <>
            <p className="bms-text-muted">Este QR es de demostración. Marcarlo como pagado solo cambia el estado de prueba.</p>
            {delivery.qr_cadena && <DemoQr key={delivery.qr_cadena} payload={delivery.qr_cadena} />}
          </>}
          <PaymentDelivery payment={delivery} />
          {delivery.estado === 'PENDIENTE' && <button type="button" className="bms-btn-secondary" disabled={busy} onClick={() => void verify(delivery)}>{actionLabel(delivery.metodo_pago)}</button>}
          {error && <p role="alert" className="operations-error">{error}</p>}
        </div>
      </WorkspaceDialog>}
    </div>
  );
}
