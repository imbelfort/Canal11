import { useToast } from '../../context/ToastContext';
import React, { useState, useEffect } from 'react';
import type { CatalogFile } from '../../services/parrillaMedia';
import { WorkspaceDialog } from '../Common/WorkspaceDialog';
import { SpotFilePicker } from './SpotFilePicker';
import { ProgramCatalog } from './ProgramCatalog';
import { ClientRegistration } from './RegistrationDialogs';
import { ClientDetails, type AdvertisingClient } from './ClientDetails';
import { WhatsAppContact } from './WhatsAppContact';
import { CobrosPublicitarios } from './CobrosPublicitarios';
import { bmsApi } from '../../services/bmsApi';
import type { ProgrammingSection } from '../../navigation';
import { CirclePause, CirclePlay, CircleX, Clock, Layers, Tv, CreditCard, Plus, FileText, UserPlus, Film } from 'lucide-react';

export const ProgramadorView: React.FC<{ section: ProgrammingSection; onSectionChange: (section: ProgrammingSection) => void; onOpenParrilla: () => void }> = ({
  section: activeSubTab, onSectionChange: setActiveSubTab, onOpenParrilla,
}) => {
  const notify = useToast();
  const [parrillaHoy, setParrillaHoy] = useState<any>(null);
  const [clientRegistrationOpen, setClientRegistrationOpen] = useState(false);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [clientes, setClientes] = useState<AdvertisingClient[]>([]);
  const [clientDetailsId, setClientDetailsId] = useState<number | null>(null);
  const [billingClientId, setBillingClientId] = useState<number>();
  const clientDetails = clientes.find(client => client.id === clientDetailsId);
  const [spots, setSpots] = useState<any[]>([]);
  const [pautas, setPautas] = useState<any[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(true);
  const [scheduleError, setScheduleError] = useState('');

  const [spotOpen, setSpotOpen] = useState(false);
  const [pautaOpen, setPautaOpen] = useState(false);
  const [spotAsset, setSpotAsset] = useState<CatalogFile | null>(null);
  const [spotTitle, setSpotTitle] = useState('');
  const [spotId, setSpotId] = useState('');
  const [spotPicker, setSpotPicker] = useState<{ existingId?: number } | null>(null);
  const [spotBusy, setSpotBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [spotFeedback, setSpotFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const activeClients = clientes.filter(client => client.estado === 'ACTIVO');
  const scheduleDate = parrillaHoy?.fecha?.slice(0, 10);
  const campaignSpots = spots.filter(spot => spot.estado === 'ACTIVO' && spot.cliente?.estado === 'ACTIVO'
    && (!scheduleDate || (spot.fecha_vigencia_inicio <= scheduleDate && scheduleDate <= spot.fecha_vigencia_fin)));
  const selectedSpot = campaignSpots.find(spot => String(spot.id) === spotId);
  const segments = (parrillaHoy?.items ?? []).filter((item: any) => item.media_playout?.event_type !== 'COMMERCIAL')
    .map((item: any) => ({
      ...item,
      unavailable: parrillaHoy.estado === 'CERRADA' ? 'Parrilla cerrada'
        : !['PROGRAMADO', 'AJUSTADO'].includes(item.estado) ? `Estado: ${item.estado}`
        : item.programa && item.programa.estado !== 'ACTIVO' ? 'Programa no activo' : '',
    }));
  const eligibleSegments = segments.filter((item: any) => !item.unavailable);

  const changeClientStatus = async (client: { id: number; razon_social: string; estado: string }) => {
    const next = client.estado === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO';
    const prompt = next === 'INACTIVO'
      ? `¿Inactivar «${client.razon_social}»? Sus spots quedarán bloqueados para nuevos cobros y pautas.`
      : `¿Reactivar «${client.razon_social}»?`;
    if (!window.confirm(prompt)) return;
    setStatusBusy(true);
    try {
      const { cliente } = await bmsApi.updateClientStatus(client.id, next);
      setClientes(previous => previous.map(item => item.id === cliente.id ? { ...item, ...cliente } : item));
      notify(`Cliente ${next.toLowerCase()}.`);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  const cancelPauta = async (pauta: { id: number; spot?: { titulo_spot: string } }) => {
    if (!window.confirm(`¿Cancelar la pauta de «${pauta.spot?.titulo_spot ?? 'este spot'}»?`)) return;
    setStatusBusy(true);
    try {
      await bmsApi.cancelPauta(pauta.id);
      setPautas(previous => previous.map(item => item.id === pauta.id ? { ...item, estado: 'CANCELADO' } : item));
      notify('Pauta cancelada.');
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  const changeSpotStatus = async (id: number, next: 'ACTIVO' | 'SUSPENDIDO' | 'VENCIDO') => {
    setStatusBusy(true);
    try {
      const { spot } = await bmsApi.updateSpotStatus(id, next);
      setSpots(previous => previous.map(item => item.id === spot.id ? spot : item));
      notify(`Spot ${next.toLowerCase()}.`);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  const selectSpotFile = async (asset: CatalogFile) => {
    if (spotPicker?.existingId) {
      await bmsApi.linkSpotFile(spotPicker.existingId, Number(asset.id.split(':')[1]));
      await loadData();
      notify('Video aprobado vinculado al spot.');
      return;
    }

    setSpotAsset(asset);
    setSpotTitle(previous => previous || asset.titulo.slice(0, 150));
  };

  useEffect(() => {
    setSpotFeedback(null);
    if (activeSubTab !== 'pagos') setBillingClientId(undefined);
    if (activeSubTab !== 'clientes') setClientDetailsId(null);
    loadData();
  }, [activeSubTab]);

  const loadData = async () => {
    try {
      if (activeSubTab === 'clientes') {
        setClientsLoading(true);
        try { setClientes(await bmsApi.getClientes()); } finally { setClientsLoading(false); }
      } else if (activeSubTab === 'spots') {
        const sp = await bmsApi.getSpots();
        const cl = await bmsApi.getClientes();
        setSpots(sp);
        setClientes(cl);
      } else if (activeSubTab === 'pautas') {
        setScheduleLoading(true);
        setScheduleError('');
        await Promise.allSettled([
          bmsApi.getPautas().then(setPautas).catch(err => notify(err.message, 'error')),
          bmsApi.getParrillaHoy().then(setParrillaHoy).catch(err => {
            setParrillaHoy(null);
            setScheduleError(err.message);
          }).finally(() => setScheduleLoading(false)),
          bmsApi.getSpots().then(setSpots).catch(err => notify(err.message, 'error')),
        ]);
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  };

  return (
    <div className="bms-container">
      {/* Subnavegacion estilizada */}
      <div className="bms-subnav">
        <button
          className={`bms-tab-btn ${activeSubTab === 'catalogo' ? 'active' : ''}`}
          onClick={() => setActiveSubTab('catalogo')}
        >
          <Tv size={15} />
          <span>Programas</span>
        </button>
        <button
          className={`bms-tab-btn ${activeSubTab === 'clientes' ? 'active' : ''}`}
          onClick={() => setActiveSubTab('clientes')}
        >
          <UserPlus size={15} />
          <span>Clientes publicitarios</span>
        </button>
        <button
          className={`bms-tab-btn ${activeSubTab === 'spots' ? 'active' : ''}`}
          onClick={() => setActiveSubTab('spots')}
        >
          <Film size={15} />
          <span>Spots publicitarios</span>
        </button>
        <button
          className={`bms-tab-btn ${activeSubTab === 'pautas' ? 'active' : ''}`}
          onClick={() => setActiveSubTab('pautas')}
        >
          <Layers size={15} />
          <span>Pautas y tandas comerciales</span>
        </button>
        <button
          className={`bms-tab-btn ${activeSubTab === 'pagos' ? 'active' : ''}`}
          onClick={() => setActiveSubTab('pagos')}
        >
          <CreditCard size={15} />
          <span>Cobros publicitarios</span>
        </button>
      </div>

      <div className="bms-content-area">
                {activeSubTab === 'catalogo' && <ProgramCatalog />}

        {/* CLIENTES (CU6) */}
        {activeSubTab === 'clientes' && (
          <div className="fade-in">
            <div className="bms-card">
              <header className="program-catalog-header">
                <h2>Clientes publicitarios</h2>
                <button type="button" className="bms-btn-primary" aria-haspopup="dialog" onClick={() => setClientRegistrationOpen(true)}><UserPlus size={15} /> Nuevo cliente</button>
              </header>
              {!clientes.length && <p role="status">{clientsLoading ? 'Cargando clientes…' : 'No hay clientes registrados.'}</p>}
              <div className="bms-table-container">
                <table className="bms-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Razón social</th>
                      <th>NIT</th>
                      <th>Contacto</th>
                      <th>Spots Registrados</th>
                      <th>Estado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {clientes.map((c) => (
                      <tr key={c.id}>
                        <td><strong>#{c.id}</strong></td>
                        <td><button type="button" className="client-name" aria-haspopup="dialog" onClick={() => setClientDetailsId(c.id)}>{c.razon_social}</button></td>
                        <td>{c.nit}</td>
                        <td>{c.contacto && <strong>{c.contacto}</strong>}{c.telefono && <small><WhatsAppContact phone={c.telefono} /></small>}{c.email && <small>{c.email}</small>}{!c.contacto && !c.telefono && !c.email && 'Sin registrar'}</td>
                        <td>{c.spots?.length || 0} comerciales</td>
                        <td><span className={`bms-status-indicator ${c.estado === 'ACTIVO' ? 'status-ok' : 'status-err'}`}>{c.estado}</span></td>
                        <td><div className="operations-actions">
                          <button type="button" title={c.estado === 'ACTIVO' ? 'Inactivar cliente' : 'Reactivar cliente'}
                            aria-label={`${c.estado === 'ACTIVO' ? 'Inactivar' : 'Reactivar'} ${c.razon_social}`} disabled={statusBusy} onClick={() => void changeClientStatus(c)}>
                            {c.estado === 'ACTIVO' ? <CirclePause size={15} aria-hidden="true" /> : <CirclePlay size={15} aria-hidden="true" />}
                          </button>
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* SPOTS (CU6) */}
        {activeSubTab === 'spots' && (
          <div className="fade-in">
            <div className="bms-card">
              <header className="program-catalog-header">
                <h2>Spots publicitarios</h2>
                <button type="button" className="bms-btn-primary" aria-haspopup="dialog" onClick={() => {
                  setSpotTitle(''); setSpotAsset(null); setSpotFeedback(null); setSpotOpen(true);
                }}><Plus size={15} /> Nuevo spot</button>
              </header>
              {!spots.length && <p className="bms-text-muted">No hay spots registrados.</p>}
              <div className="bms-table-container">
                <table className="bms-table">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Comercial</th>
                      <th>Cliente</th>
                      <th>Duración</th>
                      <th>Vigencia</th>
                      <th>Video</th>
                      <th>Estado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spots.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.codigo_spot}</strong></td>
                        <td>{s.titulo_spot}</td>
                        <td><strong>{s.cliente?.razon_social || 'N/A'}</strong></td>
                        <td>{s.duracion_segundos} seg</td>
                        <td><small>{s.fecha_vigencia_inicio} a {s.fecha_vigencia_fin}</small></td>
                        <td>{s.archivo?.qc?.status === 'APROBADO_TECNICO' ? s.archivo.titulo : 'Pendiente'}</td>
                        <td><span className={`bms-status-indicator ${s.estado === 'ACTIVO' ? 'status-ok' : 'status-err'}`}>{s.estado}</span>
                          {s.cliente?.estado !== 'ACTIVO' && <small>Bloqueado por cliente inactivo</small>}
                        </td>
                        <td><div className="operations-actions">
                          <button type="button" title={s.estado === 'ACTIVO' ? 'Suspender spot' : 'Reactivar spot'}
                            aria-label={`${s.estado === 'ACTIVO' ? 'Suspender' : 'Reactivar'} ${s.titulo_spot}`} disabled={statusBusy} onClick={() => void changeSpotStatus(s.id, s.estado === 'ACTIVO' ? 'SUSPENDIDO' : 'ACTIVO')}>
                            {s.estado === 'ACTIVO' ? <CirclePause size={15} aria-hidden="true" /> : <CirclePlay size={15} aria-hidden="true" />}
                          </button>
                          {s.estado !== 'VENCIDO' && <button type="button" title="Marcar como vencido" aria-label={`Marcar como vencido ${s.titulo_spot}`}
                            disabled={statusBusy} onClick={() => void changeSpotStatus(s.id, 'VENCIDO')}><Clock size={15} aria-hidden="true" /></button>}
                          {s.archivo?.qc?.status !== 'APROBADO_TECNICO' && <button type="button" onClick={() => setSpotPicker({ existingId: s.id })}>Vincular video</button>}
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* PAUTAS (CU6) */}
        {activeSubTab === 'pautas' && (
          <div className="fade-in">
            <div className="bms-card">
              <header className="program-catalog-header">
                <h2>Pautas comerciales</h2>
                <button type="button" className="bms-btn-primary" aria-haspopup="dialog" onClick={() => {
                  setSpotId(''); setSpotFeedback(null); setPautaOpen(true);
                }}><Layers size={15} /> Agregar pauta</button>
              </header>
              {!pautas.length && <p className="bms-text-muted">No hay pautas registradas.</p>}
              <div className="bms-table-container">
                <table className="bms-table">
                  <thead>
                    <tr>
                      <th>Bloque Destino</th>
                      <th>Spot</th>
                      <th>Cliente</th>
                      <th>Tanda</th>
                      <th>Orden</th>
                      <th>Estado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pautas.map((pt) => (
                      <tr key={pt.id}>
                        <td><strong>{pt.item_parrilla?.hora_inicio} - {pt.item_parrilla?.media_playout?.title ?? pt.item_parrilla?.programa?.titulo}</strong></td>
                        <td>{pt.spot?.titulo_spot}</td>
                        <td>{pt.spot?.cliente?.razon_social}</td>
                        <td><span className="bms-pill-badge bms-badge-blue">{pt.tanda_bloque === 'INICIO_PROGRAMA' ? 'Antes del segmento' : 'Después del segmento'}</span></td>
                        <td>#{pt.orden}</td>
                        <td><span className={`bms-status-indicator ${pt.estado === 'CANCELADO' ? 'status-err' : 'status-ok'}`}>{pt.estado}</span></td>
                        <td>{pt.estado === 'PAUTADO' && <div className="operations-actions">
                          <button type="button" title="Cancelar pauta" aria-label={`Cancelar pauta de ${pt.spot?.titulo_spot ?? pt.id}`}
                            disabled={statusBusy} onClick={() => void cancelPauta(pt)}><CircleX size={15} aria-hidden="true" /></button>
                        </div>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeSubTab === 'pagos' && <CobrosPublicitarios initialClientId={billingClientId} />}
        {activeSubTab === 'clientes' && clientDetails && <ClientDetails key={clientDetails.id} client={clientDetails}
          onClose={() => setClientDetailsId(null)}
          onUpdate={updated => setClientes(previous => previous.map(client => client.id === updated.id ? updated : client))}
          onNewPayment={() => {
            setBillingClientId(clientDetails.id);
            setClientDetailsId(null);
            setActiveSubTab('pagos');
          }} />}
      </div>
      {activeSubTab === 'clientes' && clientRegistrationOpen && <ClientRegistration
        onClose={() => setClientRegistrationOpen(false)}
        onCreated={() => { setClientRegistrationOpen(false); void loadData(); }}
      />}
      {activeSubTab === 'spots' && spotOpen && <WorkspaceDialog title="Nuevo spot" busy={spotBusy} onClose={() => setSpotOpen(false)}>
        <form className="workspace-dialog-body registration-form" onSubmit={async event => {
          event.preventDefault();
          if (spotBusy) return;
          const fields = new FormData(event.currentTarget);
          const value = (name: string) => String(fields.get(name) ?? '').trim();
          setSpotBusy(true);
          setSpotFeedback(null);
          try {
            await bmsApi.createSpot({
              id_cliente: Number(value('cliente')),
              titulo_spot: value('titulo'),
              codigo_spot: value('codigo') || null,
              estado: value('estado'),
              duracion_segundos: spotAsset ? Math.max(1, Math.round(spotAsset.duracion_ms / 1000)) : Number(value('duracion')),
              id_archivo_parrilla: spotAsset ? Number(spotAsset.id.split(':')[1]) : null,
              fecha_vigencia_inicio: value('start') || null,
              fecha_vigencia_fin: value('end') || null,
            });
            setSpotOpen(false);
            notify('Spot guardado.');
            await loadData();
          } catch (err) {
            setSpotFeedback({ error: true, text: (err as Error).message });
            notify((err as Error).message, 'error');
          } finally {
            setSpotBusy(false);
          }
        }}>
          <fieldset className="registration-fields" disabled={spotBusy}>
            <legend>Identificación</legend>
            <label className="bms-form-group registration-full">Cliente
              <select name="cliente" required defaultValue=""><option value="">Selecciona un cliente activo</option>
                {activeClients.map(client => <option key={client.id} value={client.id}>{client.razon_social} · NIT {client.nit}</option>)}
              </select>
            </label>
            <label className="bms-form-group registration-full">Título del spot<input name="titulo" value={spotTitle} onChange={event => setSpotTitle(event.target.value)} maxLength={150} required /></label>
            <label className="bms-form-group">Código (opcional)<input name="codigo" maxLength={50} placeholder="Automático si se deja vacío" /></label>
            <label className="bms-form-group">Estado<select name="estado" defaultValue="ACTIVO"><option value="ACTIVO">Activo</option><option value="SUSPENDIDO">Suspendido</option><option value="VENCIDO">Vencido</option></select></label>
          </fieldset>
          <fieldset className="registration-fields" disabled={spotBusy}>
            <legend>Material y vigencia</legend>
            <div className="registration-full operations-actions">
              <button type="button" onClick={() => setSpotPicker({})}>{spotAsset ? 'Cambiar video' : 'Elegir video aprobado'}</button>
              {spotAsset && <span>{spotAsset.titulo}</span>}
            </div>
            <label className="bms-form-group registration-full">{spotAsset ? 'Duración del video (segundos)' : 'Duración prevista (segundos)'}
              <input name="duracion" key={spotAsset?.id ?? 'manual'} type="number" min={1} max={86400}
                defaultValue={spotAsset ? Math.max(1, Math.round(spotAsset.duracion_ms / 1000)) : undefined} readOnly={Boolean(spotAsset)} required />
              {!spotAsset && <small>Vincula un video aprobado antes de pautar este spot.</small>}
            </label>
            <label className="bms-form-group">Inicio de vigencia<input name="start" type="date" /><small>Por defecto, hoy en Bolivia.</small></label>
            <label className="bms-form-group">Fin de vigencia<input name="end" type="date" /><small>Por defecto, seis meses desde el inicio.</small></label>
          </fieldset>
          {!activeClients.length && <p className="bms-text-muted">Registra un cliente activo para guardar el spot.</p>}
          {spotFeedback && <p className="operations-error" role="alert">{spotFeedback.text}</p>}
          <div className="registration-actions">
            <button type="button" className="bms-btn-secondary" disabled={spotBusy} onClick={() => setSpotOpen(false)}>Cancelar</button>
            <button type="submit" className="bms-btn-primary" disabled={spotBusy || !activeClients.length}>{spotBusy ? 'Guardando…' : 'Guardar spot'}</button>
          </div>
        </form>
      </WorkspaceDialog>}
      {activeSubTab === 'pautas' && pautaOpen && <WorkspaceDialog title="Agregar pauta" description="Programa un pase antes o después de un segmento de la parrilla de hoy." busy={spotBusy} onClose={() => setPautaOpen(false)}>
        <form className="workspace-dialog-body registration-form" onSubmit={async event => {
          event.preventDefault();
          if (spotBusy || selectedSpot?.archivo?.qc?.status !== 'APROBADO_TECNICO') return;
          const fields = new FormData(event.currentTarget);
          setSpotBusy(true);
          setSpotFeedback(null);
          try {
            await bmsApi.createPauta({ id_item_parrilla: Number(fields.get('bloque')), id_spot: Number(spotId), tanda_bloque: String(fields.get('tanda')) });
            setPautaOpen(false);
            notify('Pase publicitario agregado a la Parrilla.');
            await loadData();
          } catch (err) {
            setSpotFeedback({ error: true, text: (err as Error).message });
            notify((err as Error).message, 'error');
          } finally {
            setSpotBusy(false);
          }
        }}>
          <fieldset className="registration-fields" disabled={spotBusy}>
            <legend>Orden de salida</legend>
            <label className="bms-form-group registration-full">Segmento del programa
              <select name="bloque" required defaultValue="" disabled={scheduleLoading || !!scheduleError}>
                <option value="">{scheduleLoading ? 'Cargando segmentos…' : 'Selecciona un segmento'}</option>
                {segments.map((item: any) => <option key={item.id} value={item.id} disabled={Boolean(item.unavailable)}>
                  {item.hora_inicio?.slice(0, 5)} · {item.media_playout?.title ?? item.programa?.titulo ?? `Bloque ${item.id}`}{item.unavailable ? ` · ${item.unavailable}` : ''}
                </option>)}
              </select>
            </label>
            <label className="bms-form-group">Spot
              <select value={spotId} onChange={event => { setSpotId(event.target.value); setSpotFeedback(null); }} required>
                <option value="">Selecciona un spot vigente</option>
                {campaignSpots.map(spot => <option key={spot.id} value={spot.id}>{spot.titulo_spot}{spot.archivo?.qc?.status === 'APROBADO_TECNICO' ? '' : ' · requiere video aprobado'}</option>)}
              </select>
            </label>
            <label className="bms-form-group">Momento de salida
              <select name="tanda" defaultValue="FIN_PROGRAMA"><option value="INICIO_PROGRAMA">Antes del segmento</option><option value="FIN_PROGRAMA">Después del segmento</option></select>
            </label>
          </fieldset>
          {!scheduleLoading && (scheduleError || !eligibleSegments.length) && <div>
            <p className={scheduleError ? 'operations-error' : 'bms-text-muted'} role={scheduleError ? 'alert' : 'status'}>
              {scheduleError ? `No se pudo cargar la parrilla. ${scheduleError}` : !parrillaHoy?.id && !segments.length ? 'Hoy todavía no hay una parrilla guardada. Arma un bloque con un segmento de programa.' :
                parrillaHoy.estado === 'CERRADA' ? 'La parrilla de hoy está cerrada.' :
                !segments.length ? 'La parrilla de hoy no tiene segmentos de programa. Agrega un segmento para poder pautar.' :
                'Los segmentos disponibles no admiten nuevas pautas. El selector indica el motivo de cada uno.'}
            </p>
            <div className="operations-actions">
              {scheduleError ? <button type="button" onClick={() => void loadData()}>Reintentar carga</button> :
                <button type="button" onClick={() => { setPautaOpen(false); onOpenParrilla(); }}>Ir a Parrilla</button>}
            </div>
          </div>}
          {!campaignSpots.length && <p className="bms-text-muted">Se necesita un spot activo y vigente.</p>}
          {selectedSpot && selectedSpot.archivo?.qc?.status !== 'APROBADO_TECNICO' && <div className="operations-actions">
            <button type="button" disabled={spotBusy} onClick={() => setSpotPicker({ existingId: selectedSpot.id })}>Vincular video aprobado</button>
          </div>}
          {spotFeedback && <p className="operations-error" role="alert">{spotFeedback.text}</p>}
          <div className="registration-actions">
            <button type="button" className="bms-btn-secondary" disabled={spotBusy} onClick={() => setPautaOpen(false)}>Cancelar</button>
            <button type="submit" className="bms-btn-primary" disabled={spotBusy || scheduleLoading || !eligibleSegments.length || selectedSpot?.archivo?.qc?.status !== 'APROBADO_TECNICO'}>{spotBusy ? 'Guardando…' : 'Agregar a la Parrilla'}</button>
          </div>
        </form>
      </WorkspaceDialog>}
      {spotPicker && <SpotFilePicker onSelect={selectSpotFile} onClose={() => setSpotPicker(null)} />}
    </div>
  );
};
