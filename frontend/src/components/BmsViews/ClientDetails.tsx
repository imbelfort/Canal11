import { useEffect, useState, type FormEvent } from 'react';
import { useToast } from '../../context/ToastContext';
import { bmsApi } from '../../services/bmsApi';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { canSharePayment, formatAmount, PaymentDelivery, type BillingContact, type Cobro } from './CobrosPublicitarios';
import { WhatsAppContact } from './WhatsAppContact';

interface ClientSpot {
  id: number;
  titulo_spot: string;
  codigo_spot: string;
  estado: string;
}

export interface AdvertisingClient extends BillingContact {
  id: number;
  nit: string;
  estado: string;
  contacto?: string | null;
  spots?: ClientSpot[];
}

export function ClientDetails({ client, onClose, onUpdate, onNewPayment }: {
  client: AdvertisingClient;
  onClose: () => void;
  onUpdate: (client: AdvertisingClient) => void;
  onNewPayment: () => void;
}) {
  const notify = useToast();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [payments, setPayments] = useState<Cobro[] | null>(null);
  const [expandedPayment, setExpandedPayment] = useState<number | null>(null);
  const [active, inactive] = [true, false].map(isActive =>
    (client.spots ?? []).filter(spot => (spot.estado === 'ACTIVO') === isActive));

  useEffect(() => {
    let current = true;
    bmsApi.getPagos(client.id)
      .then(rows => { if (current) setPayments(rows.filter(canSharePayment)); })
      .catch(err => { if (current) setPaymentError(err.message); });
    return () => { current = false; };
  }, [client.id]);

  async function saveContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    setSaving(true);
    setSaveError('');
    try {
      const { cliente } = await bmsApi.updateClientContact(client.id, {
        contacto: value('contacto'), telefono: value('telefono'), email: value('email'),
      });
      onUpdate(cliente);
      setEditing(false);
      notify('Datos de contacto actualizados.');
    } catch (err) {
      setSaveError((err as Error).message);
      notify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return <WorkspaceDialog wide title={client.razon_social} description={`NIT ${client.nit} · ${client.estado}`} busy={saving} onClose={onClose}>
    <div className="workspace-dialog-body client-details">
      <section className="operations-panel">
        <header className="program-catalog-header">
          <h3>Datos de contacto</h3>
          {!editing && <button type="button" className="bms-btn-secondary" onClick={() => setEditing(true)}>Editar contacto</button>}
        </header>
        {editing ? <form className="registration-form" onSubmit={saveContact}>
          <fieldset className="registration-fields" disabled={saving}>
            <label className="bms-form-group">Persona de contacto<input name="contacto" maxLength={100} defaultValue={client.contacto ?? ''} /></label>
            <label className="bms-form-group">Teléfono / WhatsApp<input name="telefono" type="tel" maxLength={30} defaultValue={client.telefono ?? ''} /></label>
            <label className="bms-form-group registration-full">Correo<input name="email" type="email" maxLength={150} defaultValue={client.email ?? ''} /></label>
          </fieldset>
          {saveError && <p className="operations-error" role="alert">{saveError}</p>}
          <div className="registration-actions">
            <button type="button" className="bms-btn-secondary" disabled={saving} onClick={() => { setEditing(false); setSaveError(''); }}>Cancelar</button>
            <button type="submit" className="bms-btn-primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar contacto'}</button>
          </div>
        </form> : <>
          <dl className="client-contacts">
            <div><dt>Persona de contacto</dt><dd>{client.contacto || 'Sin registrar'}</dd></div>
            <div><dt>Teléfono</dt><dd>{client.telefono ? <WhatsAppContact phone={client.telefono} /> : 'Sin registrar'}</dd></div>
            <div><dt>Correo</dt><dd>{client.email || 'Sin registrar'}</dd></div>
          </dl>
          <div className="operations-actions">
            {client.email && <a className="bms-btn-secondary" href={`mailto:${encodeURIComponent(client.email).replace('%40', '@')}`}>Escribir correo</a>}
          </div>
        </>}
      </section>
      <div className="client-spots">
        {[{ rows: active, label: 'activos' }, { rows: inactive, label: 'inactivos' }].map(({ rows, label }) =>
          <section key={label} className="operations-panel">
            <h3>Spots {label} · {rows.length}</h3>
            {rows.length ? <ul>{rows.map(spot => <li key={spot.id}>
              <strong>{spot.titulo_spot}</strong><small>{spot.codigo_spot} · {spot.estado}</small>
            </li>)}</ul> : <p className="bms-text-muted">Sin spots {label}.</p>}
          </section>)}
      </div>
      <section className="operations-panel">
        <header className="program-catalog-header">
          <h3>Cobros pendientes para compartir</h3>
          {client.estado === 'ACTIVO' && active.length > 0 && <button type="button" className="bms-btn-primary" onClick={onNewPayment}>Nuevo cobro</button>}
        </header>
        {paymentError && <p role="alert" className="operations-error">{paymentError}</p>}
        {!payments && !paymentError && <p role="status">Cargando cobros…</p>}
        {payments?.length === 0 && <p className="bms-text-muted">No hay enlaces de pago ni QR reales pendientes.</p>}
        {payments?.map(payment => <div key={payment.id} className="client-payment">
          <button type="button" className="bms-btn-secondary" aria-expanded={expandedPayment === payment.id}
            onClick={() => setExpandedPayment(expandedPayment === payment.id ? null : payment.id)}>
            {payment.concepto} · {formatAmount(payment.monto, payment.moneda)}
          </button>
          {expandedPayment === payment.id && <PaymentDelivery payment={{ ...payment, cliente: client }} />}
        </div>)}
      </section>
    </div>
  </WorkspaceDialog>;
}
