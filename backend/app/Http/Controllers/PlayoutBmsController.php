<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\Usuario;
use App\Models\ArchivoParrilla;
use App\Services\MediaQualityCheck;
use Illuminate\Support\Facades\Storage;
use App\Models\Rol;
use App\Models\CategoriaPrograma;
use App\Models\Programa;
use App\Models\Parrilla;
use App\Models\ItemParrilla;
use App\Models\MaterialVideo;
use App\Models\ValidacionEmision;
use App\Models\ClientePublicitario;
use App\Models\SpotPublicitario;
use App\Models\PautaComercial;
use App\Models\EmisionRealLog;
use App\Models\AuditoriaSistema;
use App\Models\Reporte;
use App\Models\Pago;
use App\Services\PagoFacilService;
use App\Services\StripeCheckoutService;
use Carbon\Carbon;
use Illuminate\Support\Str;
use Illuminate\Support\Facades\DB;

class PlayoutBmsController extends Controller
{
    private const CHANNEL = 'SENIAL_PRINCIPAL_HD';
    private const TIMEZONE = 'America/La_Paz';

    // ==========================================
    // BUSCADOR UNIVERSAL TIPO GMAIL
    // ==========================================
    public function search(Request $request)
    {
        abort_unless($request->user()->estado === 'ACTIVO', 403);
        $filters = $request->validate(['q' => 'nullable|string|max:150']);
        $q = trim($filters['q'] ?? '');
        if (!$q) {
            return response()->json(['results' => []]);
        }

        $roles = $request->user()->roles()->pluck('nombre');
        $admin = $roles->contains('ADMINISTRADOR');
        $programming = $admin || $roles->contains('PROGRAMADOR');
        $quality = $admin || $roles->contains('ENCARGADO_CONTENIDOS');
        $results = [];

        if ($programming) {
            // 1. Programas
            $programas = Programa::with('categoria')
                ->where('titulo', 'ILIKE', "%{$q}%")
                ->orWhere('codigo', 'ILIKE', "%{$q}%")
                ->limit(5)->get();
            foreach ($programas as $p) {
                $results[] = [
                    'type' => 'PROGRAMA',
                    'title' => "{$p->codigo} - {$p->titulo}",
                    'subtitle' => "Categoría: " . ($p->categoria->nombre ?? 'N/A') . " | {$p->duracion_estandar_minutos} min",
                    'category' => 'Catálogo',
                    'data' => $p
                ];
            }
        }

        if ($quality) {
            // 2. Materiales de Video (MAM)
            $materiales = MaterialVideo::where('titulo_clip', 'ILIKE', "%{$q}%")
                ->orWhere('codigo_material', 'ILIKE', "%{$q}%")
                ->limit(5)->get();
            foreach ($materiales as $m) {
                $results[] = [
                    'type' => 'MATERIAL_MAM',
                    'title' => "{$m->codigo_material} - {$m->titulo_clip}",
                    'subtitle' => "Formato: {$m->formato} | {$m->duracion_segundos}s | Estado: {$m->estado}",
                    'category' => 'Ingesta MAM',
                    'data' => $m
                ];
            }
        }

        if ($programming) {
            // 3. Clientes Publicitarios
            $clientes = ClientePublicitario::where('razon_social', 'ILIKE', "%{$q}%")
                ->orWhere('nit', 'ILIKE', "%{$q}%")
                ->orWhere('contacto', 'ILIKE', "%{$q}%")
                ->limit(5)->get();
            foreach ($clientes as $c) {
                $results[] = [
                    'type' => 'CLIENTE',
                    'title' => $c->razon_social,
                    'subtitle' => "NIT: {$c->nit} | Contacto: {$c->contacto} | Tel: {$c->telefono}",
                    'category' => 'Comercial',
                    'data' => $c
                ];
            }

            // 4. Spots Publicitarios
            $spots = SpotPublicitario::with(['cliente', 'archivo'])
                ->where('titulo_spot', 'ILIKE', "%{$q}%")
                ->orWhere('codigo_spot', 'ILIKE', "%{$q}%")
                ->limit(5)->get();
            foreach ($spots as $s) {
                $results[] = [
                    'type' => 'SPOT',
                    'title' => "{$s->codigo_spot} - {$s->titulo_spot}",
                    'subtitle' => "Cliente: " . ($s->cliente->razon_social ?? 'N/A') . " | {$s->duracion_segundos}s",
                    'category' => 'Comercial',
                    'data' => $s
                ];
            }
        }

        if ($admin) {
            // 5. Usuarios
            $usuarios = Usuario::where('nombre', 'ILIKE', "%{$q}%")
                ->orWhere('apellidos', 'ILIKE', "%{$q}%")
                ->orWhere('email', 'ILIKE', "%{$q}%")
                ->limit(5)->get();
            foreach ($usuarios as $u) {
                $results[] = [
                    'type' => 'USUARIO',
                    'title' => "{$u->nombre} {$u->apellidos}",
                    'subtitle' => "Email: {$u->email} | Usuario: {$u->usuario_sistema} | CI: {$u->ci}",
                    'category' => 'Administración',
                    'data' => $u
                ];
            }
        }

        // 6. Parrillas
        $parrillas = Parrilla::where('descripcion', 'ILIKE', "%{$q}%")
            ->orWhereRaw('CAST(fecha AS TEXT) ILIKE ?', ["%{$q}%"])
            ->limit(5)->get();
        foreach ($parrillas as $pr) {
            $results[] = [
                'type' => 'PARRILLA',
                'title' => "Parrilla: {$pr->fecha} ({$pr->canal_senial})",
                'subtitle' => "Estado: {$pr->estado} | {$pr->descripcion}",
                'category' => 'Programación',
                'data' => $pr
            ];
        }

        return response()->json(['results' => $results]);
    }

    // ==========================================
    // CU1: USUARIOS Y ROLES (ADMINISTRADOR)
    // ==========================================
    public function getUsuarios()
    {
        return response()->json(Usuario::with('roles')->orderBy('id_usuario', 'asc')->get());
    }

    public function createUsuario(Request $request)
    {
        $validated = $request->validate([
            'nombre' => 'required|string',
            'apellidos' => 'required|string',
            'ci' => 'required|string|unique:usuario,ci',
            'email' => 'required|email|unique:usuario,email',
            'password' => 'required|string',
            'rol_id' => 'nullable|integer',
            'telefono' => 'nullable|string',
            'direccion' => 'nullable|string',
            'usuario_sistema' => 'nullable|string|unique:usuario,usuario_sistema',
            'fecha_nacimiento' => 'nullable|date'
        ]);

        $usuario = Usuario::create([
            'nombre' => $validated['nombre'],
            'apellidos' => $validated['apellidos'],
            'ci' => $validated['ci'],
            'email' => $validated['email'],
            'telefono' => $validated['telefono'] ?? null,
            'direccion' => $validated['direccion'] ?? null,
            'usuario_sistema' => $validated['usuario_sistema'] ?? explode('@', $validated['email'])[0],
            'password' => $validated['password'],
            'estado' => 'ACTIVO',
            'fecha_nacimiento' => $validated['fecha_nacimiento'] ?? null,
            'fecha_creacion' => Carbon::now(),
            'fecha_modificacion' => Carbon::now()
        ]);

        if (!empty($validated['rol_id'])) {
            $usuario->roles()->attach($validated['rol_id']);
        } else {
            // Asignar rol por defecto (PROGRAMADOR si no se especifica)
            $usuario->roles()->attach(2);
        }

        AuditoriaSistema::create([
            'id_usuario' => auth()->id() ?? 1,
            'tabla_afectada' => 'usuario',
            'accion' => 'INSERT',
            'detalle' => "Alta de nuevo usuario {$usuario->email} ({$usuario->nombre} {$usuario->apellidos})"
        ]);

        return response()->json(['success' => true, 'usuario' => $usuario->load('roles')]);
    }

    public function updateUsuario(Request $request, $id)
    {
        $usuario = Usuario::findOrFail($id);
        $usuario->update($request->only([
            'nombre', 'apellidos', 'ci', 'email', 'telefono', 'direccion',
            'usuario_sistema', 'password', 'estado', 'fecha_nacimiento'
        ]));
        $usuario->fecha_modificacion = Carbon::now();
        $usuario->save();

        if ($request->has('rol_id')) {
            $usuario->roles()->sync([$request->input('rol_id')]);
        }

        AuditoriaSistema::create([
            'id_usuario' => auth()->id() ?? 1,
            'tabla_afectada' => 'usuario',
            'accion' => 'UPDATE',
            'detalle' => "Actualización de usuario #{$usuario->id_usuario} ({$usuario->email})"
        ]);

        return response()->json(['success' => true, 'usuario' => $usuario->load('roles')]);
    }

    public function deleteUsuario($id)
    {
        $usuario = Usuario::findOrFail($id);
        $usuario->estado = 'INACTIVO';
        $usuario->save();

        AuditoriaSistema::create([
            'id_usuario' => auth()->id() ?? 1,
            'tabla_afectada' => 'usuario',
            'accion' => 'DELETE',
            'detalle' => "Baja / Inactivación de usuario #{$id}"
        ]);

        return response()->json(['success' => true, 'message' => 'Usuario marcado como inactivo.']);
    }

    public function getRoles()
    {
        return response()->json(Rol::all());
    }

    public function getAuditoria()
    {
        return response()->json(AuditoriaSistema::with('usuario')
            ->whereNull('metodo_http')->orderByDesc('fecha_evento')->limit(100)->get());
    }

    // ==========================================
    // CU2: CATÁLOGO DE PROGRAMAS Y CATEGORÍAS
    // ==========================================
    public function getCategorias()
    {
        return response()->json(CategoriaPrograma::all());
    }

    public function createCategoria(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $cat = CategoriaPrograma::create($request->validate([
            'nombre' => 'required|string|max:100|unique:categoria_programa,nombre',
            'descripcion' => 'nullable|string'
        ], ['nombre.unique' => 'Ya existe una categoria con ese nombre. Seleccionala en la lista.']) + ['estado' => 'ACTIVO']);
        return response()->json(['success' => true, 'categoria' => $cat]);
    }

    public function getProgramas()
    {
        return response()->json(Programa::with(['categoria', 'materiales'])->orderBy('id', 'asc')->get());
    }

    public function createPrograma(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $validated = $request->validate([
            'titulo' => 'required|string|max:150',
            'id_categoria' => 'required|integer|exists:categoria_programa,id,estado,ACTIVO',
            'duracion_estandar_minutos' => 'required|integer|between:1,1440',
            'descripcion' => 'nullable|string',
            'clasificacion_edad' => 'required|in:ATP,TEEN_14,ADULTO_18',
            'origen' => 'required|in:NACIONAL,INTERNACIONAL,COPRODUCCION',
        ]);

        $categoria = CategoriaPrograma::findOrFail($validated['id_categoria']);
        $letters = preg_replace('/[^a-z0-9]/i', '', Str::ascii($categoria->nombre));
        $prefix = strtoupper(substr($letters, 0, 3)) ?: 'CAT';
        $programa = Programa::create([
            'codigo' => $prefix . '-' . Str::ulid(),
            'titulo' => $validated['titulo'],
            'descripcion' => $validated['descripcion'] ?? null,
            'id_categoria' => $validated['id_categoria'],
            'clasificacion_edad' => $validated['clasificacion_edad'],
            'duracion_estandar_minutos' => $validated['duracion_estandar_minutos'],
            'origen' => $validated['origen'],
            'estado' => 'ACTIVO',
            'fecha_registro' => Carbon::now()
        ]);

        return response()->json(['success' => true, 'programa' => $programa->load('categoria')]);
    }

    public function updateProgramaEstado(Request $request, Programa $programa)
    {
        $current = $this->updateCatalogStatus($request, $programa, 'ACTIVO,INACTIVO,ARCHIVADO');

        return response()->json(['success' => true, 'programa' => $current->load('categoria')]);
    }

    private function updateCatalogStatus(Request $request, \Illuminate\Database\Eloquent\Model $record, string $states): \Illuminate\Database\Eloquent\Model
    {
        $operator = $request->user();
        abort_unless($operator->canScheduleParrilla(), 403);
        $data = $request->validate(['estado' => 'required|in:' . $states]);

        return DB::transaction(function () use ($data, $operator, $record) {
            $current = $record->newQuery()->lockForUpdate()->findOrFail($record->getKey());
            if ($current->estado !== $data['estado']) {
                $old = $current->estado;
                $current->update(['estado' => $data['estado']]);
                AuditoriaSistema::create([
                    'id_usuario' => $operator->getKey(),
                    'tabla_afectada' => $current->getTable(),
                    'accion' => 'UPDATE_ESTADO',
                    'detalle' => "{$current->getTable()} #{$current->id}: {$old} → {$current->estado}",
                ]);
            }

            return $current;
        });
    }

    // ==========================================
    // CU3: PARRILLA DE PROGRAMACIÓN (PLAYLIST)
    // ==========================================
    public function getParrillas()
    {
        return response()->json(Parrilla::with(['programador', 'items.programa', 'items.validaciones', 'items.pautas.spot'])->orderBy('fecha', 'desc')->get());
    }

    public function getParrillaHoy()
    {
        $parrilla = $this->parrillaDeHoy()
            ->with(['programador', 'items.programa.materiales', 'items.validaciones', 'items.pautas.spot.cliente'])
            ->first();

        return response()->json($parrilla);
    }

    public function createParrilla(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $validated = $request->validate([
            'fecha' => 'required|date_format:Y-m-d',
            'canal_senial' => 'nullable|string|max:50',
            'descripcion' => 'nullable|string|max:200',
        ]);

        $channel = $validated['canal_senial'] ?? self::CHANNEL;
        $parrilla = DB::transaction(function () use ($validated, $channel, $request) {
            $this->lockScheduleWrites();
            abort_if(Parrilla::where('fecha', $validated['fecha'])->where('canal_senial', $channel)->exists(), 409,
                'Ya existe una parrilla para esa fecha y señal.');

            return Parrilla::create([
                'fecha' => $validated['fecha'],
                'canal_senial' => $channel,
                'descripcion' => $validated['descripcion'] ?? 'Parrilla diaria de emisión',
                'id_programador' => $request->user()->getKey(),
                'estado' => 'BORRADOR',
                'fecha_creacion' => Carbon::now(self::TIMEZONE),
            ]);
        });

        return response()->json(['success' => true, 'parrilla' => $parrilla]);
    }

    public function updateParrillaEstado(Request $request, $id)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $data = $request->validate(['estado' => 'sometimes|required|in:BORRADOR,APROBADA,PUBLICADA,CERRADA']);
        $parrilla = DB::transaction(function () use ($id, $data, $request) {
            $this->lockScheduleWrites();
            $parrilla = Parrilla::findOrFail($id);
            $target = $data['estado'] ?? 'APROBADA';
            if ($target === $parrilla->estado) {
                return $parrilla;
            }
            $allowed = match ($parrilla->estado) {
                'BORRADOR' => ['APROBADA'],
                'APROBADA' => ['BORRADOR', 'PUBLICADA'],
                'PUBLICADA' => ['CERRADA'],
                default => [],
            };
            abort_unless(in_array($target, $allowed, true), 409, 'Transición de estado no permitida.');
            if (in_array($target, ['APROBADA', 'PUBLICADA'], true)) {
                abort_unless($parrilla->items()->where('estado', '!=', 'CANCELADO')->exists(), 422, 'La parrilla está vacía.');
                $validation = $this->playoutValidation($this->compilePlayoutPlaylist($parrilla->id));
                abort_if($validation['errors'] !== [], 422, implode(' ', $validation['errors']));
            }
            $parrilla->update(['estado' => $target]);

            AuditoriaSistema::create([
                'id_usuario' => $request->user()->getKey(),
                'tabla_afectada' => 'parrilla',
                'accion' => 'UPDATE_ESTADO',
                'detalle' => "Cambio de estado de parrilla #{$id} a {$parrilla->estado}"
            ]);
            return $parrilla;
        });

        return response()->json(['success' => true, 'parrilla' => $parrilla]);
    }

    public function addItemParrilla(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $validated = $request->validate([
            'id_parrilla' => 'required|integer|exists:parrilla,id',
            'id_programa' => 'required|integer|exists:programa,id,estado,ACTIVO',
            'hora_inicio' => 'required|date_format:H:i,H:i:s',
            'hora_fin' => 'required|date_format:H:i,H:i:s',
            'tipo_emision' => 'nullable|in:VIVO,GRABADO,REPETICION,CADENA_OFICIAL',
            'observaciones' => 'nullable|string'
        ]);

        $item = DB::transaction(function () use ($validated) {
            $this->lockScheduleWrites();
            $parrilla = Parrilla::findOrFail($validated['id_parrilla']);
            $start = Carbon::parse($parrilla->fecha . ' ' . $validated['hora_inicio'], self::TIMEZONE);
            $end = Carbon::parse($parrilla->fecha . ' ' . $validated['hora_fin'], self::TIMEZONE);
            $this->assertSlotAvailable($parrilla, $start, $end);
            $item = ItemParrilla::create([
                'id_parrilla' => $validated['id_parrilla'],
                'id_programa' => $validated['id_programa'],
                'hora_inicio' => $start->format('H:i:s'),
                'hora_fin' => $end->format('H:i:s'),
                'tipo_emision' => $validated['tipo_emision'] ?? 'GRABADO',
                'estado' => 'PROGRAMADO',
                'observaciones' => $validated['observaciones'] ?? null
            ]);
            $this->finalizeScheduleEdit($parrilla);

            return $item;
        });

        return response()->json(['success' => true, 'item' => $item->load('programa')]);
    }

    public function deleteItemParrilla(Request $request, int $id)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        DB::transaction(function () use ($id) {
            $this->lockScheduleWrites();
            $item = ItemParrilla::with('parrilla')->findOrFail($id);
            $this->deleteParrillaItems($item->parrilla, $id);
        });
        return response()->json(['success' => true]);
    }

    // ==========================================
    // CU4: MAM - MATERIALES DE VIDEO
    // ==========================================
    public function getMateriales()
    {
        return response()->json(MaterialVideo::with(['programa', 'responsable'])->orderBy('id', 'desc')->get());
    }

    public function createMaterial(Request $request)
    {
        $validated = $request->validate([
            'id_programa' => 'required|integer',
            'titulo_clip' => 'required|string',
            'duracion_segundos' => 'required|integer',
            'codigo_material' => 'nullable|string',
            'formato' => 'nullable|string',
            'resolucion' => 'nullable|string',
            'ruta_servidor' => 'nullable|string',
            'observaciones' => 'nullable|string'
        ]);

        if (empty($validated['codigo_material'])) {
            $count = MaterialVideo::count() + 1;
            $validated['codigo_material'] = 'MAT-' . str_pad($count, 4, '0', STR_PAD_LEFT);
        }

        $material = MaterialVideo::create([
            'id_programa' => $validated['id_programa'],
            'codigo_material' => $validated['codigo_material'],
            'titulo_clip' => $validated['titulo_clip'],
            'formato' => $validated['formato'] ?? 'HD_1080I',
            'resolucion' => $validated['resolucion'] ?? '1920x1080',
            'duracion_segundos' => $validated['duracion_segundos'],
            'ruta_servidor' => $validated['ruta_servidor'] ?? '/mam/storage/' . Str::slug($validated['titulo_clip']) . '.mp4',
            'estado' => 'LISTO',
            'id_responsable' => auth()->id() ?? 3,
            'fecha_ingesta' => Carbon::now(),
            'observaciones' => $validated['observaciones'] ?? 'Ingesta digital validada'
        ]);

        return response()->json(['success' => true, 'material' => $material->load('programa')]);
    }

    public function updateMaterialEstado(Request $request, $id)
    {
        $mat = MaterialVideo::findOrFail($id);
        $mat->estado = $request->input('estado', 'LISTO');
        $mat->save();
        return response()->json(['success' => true, 'material' => $mat]);
    }

    // ==========================================
    // CU5: QUALITY CONTROL (QC) - VALIDACIÓN
    // ==========================================
    public function getValidaciones()
    {
        return response()->json(ValidacionEmision::with(['itemParrilla.programa', 'materialVideo', 'inspector'])->orderBy('id', 'desc')->get());
    }

    public function validarItem(Request $request)
    {
        $validated = $request->validate([
            'id_item_parrilla' => 'required|integer|exists:item_parrilla,id',
            'resultado_qc' => 'required|in:APROBADO_AIRE,RECHAZADO_FALLA_AUDIO,RECHAZADO_FALLA_VIDEO,RECHAZADO_SIN_MATERIAL,OBSERVADO,PENDIENTE',
            'id_material_video' => 'nullable|integer',
            'aspect_ratio' => 'nullable|string',
            'nivel_audio_db' => 'nullable|numeric',
            'observaciones' => 'nullable|string'
        ]);

        $item = ItemParrilla::find($validated['id_item_parrilla']);
        $matId = $validated['id_material_video'] ?? null;
        if (!$matId && $item && $item->id_programa && !$item->media_playout) {
            $mat = MaterialVideo::where('id_programa', $item->id_programa)->orderBy('id', 'desc')->first();
            if ($mat) $matId = $mat->id;
        }

        $val = ValidacionEmision::create([
            'id_item_parrilla' => $item->id,
            'id_material_video' => $matId,
            'id_inspector_qc' => $request->user('sanctum')?->getKey() ?? 3,
            'resultado_qc' => $validated['resultado_qc'],
            'aspect_ratio' => $validated['aspect_ratio'] ?? '16:9',
            'nivel_audio_db' => $validated['nivel_audio_db'] ?? -24,
            'observaciones' => $validated['observaciones'] ?? null,
            'fecha_validacion' => Carbon::now(),
        ]);

        return response()->json(['success' => true, 'validacion' => $val->load(['itemParrilla.programa', 'materialVideo', 'inspector'])]);
    }

    // ==========================================
    // CU6: PUBLICIDAD, SPOTS Y PAUTAS
    // ==========================================
    public function getClientes()
    {
        return response()->json(ClientePublicitario::with('spots')->orderBy('id', 'asc')->get());
    }

    public function createCliente(Request $request)
    {
        $validated = $request->validate([
            'razon_social' => 'required|string|max:150',
            'nit' => 'required|string|max:30|unique:cliente_publicitario,nit',
            'contacto' => 'nullable|string|max:100',
            'email' => 'nullable|email|max:150',
            'telefono' => 'nullable|string|max:30',
            'estado' => 'nullable|in:ACTIVO,INACTIVO',
        ]);

        $cliente = ClientePublicitario::create([
            'razon_social' => $validated['razon_social'],
            'nit' => $validated['nit'],
            'contacto' => $validated['contacto'] ?? null,
            'email' => $validated['email'] ?? null,
            'telefono' => $validated['telefono'] ?? null,
            'estado' => $validated['estado'] ?? 'ACTIVO'
        ]);

        return response()->json(['success' => true, 'cliente' => $cliente]);
    }

    public function getSpots()
    {
        return response()->json(SpotPublicitario::with(['cliente', 'archivo'])->orderBy('id', 'asc')->get());
    }

    public function updateClienteEstado(Request $request, ClientePublicitario $cliente)
    {
        $current = $this->updateCatalogStatus($request, $cliente, 'ACTIVO,INACTIVO');

        return response()->json(['success' => true, 'cliente' => $current->load('spots')]);
    }

    public function updateClienteContacto(Request $request, ClientePublicitario $cliente)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $cliente->update($request->validate([
            'contacto' => 'present|nullable|string|max:100',
            'email' => 'present|nullable|email|max:150',
            'telefono' => 'present|nullable|string|max:30',
        ]));

        return response()->json(['cliente' => $cliente->load('spots')]);
    }

    public function updateSpotEstado(Request $request, SpotPublicitario $spot)
    {
        $current = $this->updateCatalogStatus($request, $spot, 'ACTIVO,SUSPENDIDO,VENCIDO');

        return response()->json(['success' => true, 'spot' => $current->load(['cliente', 'archivo'])]);
    }

    public function createSpot(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $validated = $request->validate([
            'id_cliente' => 'required|integer|exists:cliente_publicitario,id,estado,ACTIVO',
            'id_archivo_parrilla' => 'nullable|integer|exists:archivo_parrilla,id',
            'titulo_spot' => 'required|string|max:150',
            'duracion_segundos' => 'required_without:id_archivo_parrilla|nullable|integer|between:1,86400',
            'codigo_spot' => 'nullable|string|max:50|unique:spot_publicitario,codigo_spot',
            'fecha_vigencia_inicio' => 'nullable|date_format:Y-m-d',
            'fecha_vigencia_fin' => 'nullable|date_format:Y-m-d',
            'estado' => 'nullable|in:ACTIVO,SUSPENDIDO,VENCIDO',
        ]);

        $file = isset($validated['id_archivo_parrilla']) ? ArchivoParrilla::findOrFail($validated['id_archivo_parrilla']) : null;
        abort_if($file && (($file->qc['status'] ?? null) !== 'APROBADO_TECNICO' || $file->duracion_ms <= 0), 422,
            'Selecciona un video aprobado por QC y con duración válida.');

        $start = $validated['fecha_vigencia_inicio'] ?? Carbon::today(self::TIMEZONE)->toDateString();
        $end = $validated['fecha_vigencia_fin'] ?? Carbon::parse($start, self::TIMEZONE)->addMonthsNoOverflow(6)->toDateString();
        abort_if($end < $start, 422, 'La vigencia termina antes de su fecha de inicio.');

        $spot = SpotPublicitario::create([
            'id_cliente' => $validated['id_cliente'],
            'id_archivo_parrilla' => $validated['id_archivo_parrilla'] ?? null,
            'codigo_spot' => $validated['codigo_spot'] ?? 'SPOT-' . Str::ulid(),
            'titulo_spot' => $validated['titulo_spot'],
            'duracion_segundos' => $file ? max(1, (int) round($file->duracion_ms / 1000)) : $validated['duracion_segundos'],
            'fecha_vigencia_inicio' => $start,
            'fecha_vigencia_fin' => $end,
            'estado' => $validated['estado'] ?? 'ACTIVO'
        ]);

        return response()->json(['success' => true, 'spot' => $spot->load(['cliente', 'archivo'])]);
    }

    public function linkSpotFile(Request $request, SpotPublicitario $spot)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $data = $request->validate(['id_archivo_parrilla' => 'required|integer|exists:archivo_parrilla,id']);
        $file = ArchivoParrilla::findOrFail($data['id_archivo_parrilla']);
        abort_unless(($file->qc['status'] ?? null) === 'APROBADO_TECNICO' && $file->duracion_ms > 0, 422,
            'Selecciona un video aprobado por QC y con duración válida.');
        $spot->update([
            'id_archivo_parrilla' => $file->id,
            'duracion_segundos' => max(1, (int) round($file->duracion_ms / 1000)),
        ]);

        return response()->json(['success' => true, 'spot' => $spot->load(['cliente', 'archivo'])]);
    }

    public function getPautas()
    {
        return response()->json(PautaComercial::with(['itemParrilla.programa', 'spot.cliente'])->orderBy('id', 'desc')->get());
    }

    public function createPauta(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $validated = $request->validate([
            'id_item_parrilla' => 'required|integer|exists:item_parrilla,id',
            'id_spot' => 'required|integer|exists:spot_publicitario,id',
            'tanda_bloque' => 'required|in:CORTE_1,INICIO_PROGRAMA,FIN_PROGRAMA',
        ]);

        $pauta = DB::transaction(function () use ($validated) {
            $this->lockScheduleWrites();
            $item = ItemParrilla::with(['parrilla', 'programa'])->lockForUpdate()->findOrFail($validated['id_item_parrilla']);
            $todayId = $this->parrillaDeHoy()->value('id');
            abort_if($item->id_parrilla !== $todayId || !in_array($item->estado, ['PROGRAMADO', 'AJUSTADO'], true)
                || $item->parrilla->estado === 'CERRADA'
                || ($item->media_playout['event_type'] ?? 'VIDEO') === 'COMMERCIAL', 422,
                'Selecciona un segmento pendiente de la Parrilla de hoy.');
            abort_if($item->programa && $item->programa->estado !== 'ACTIVO', 422, 'El programa del segmento no está activo.');
            $spot = SpotPublicitario::with(['archivo', 'cliente'])->findOrFail($validated['id_spot']);
            abort_unless($spot->vigenteEn($item->parrilla->fecha) && $spot->archivo, 422,
                'El cliente y el spot deben estar activos. El spot debe estar vigente y tener un video vinculado.');
            abort_if(($spot->archivo->qc['status'] ?? null) !== 'APROBADO_TECNICO', 422, 'El video del spot necesita aprobar el control técnico.');

            $before = $validated['tanda_bloque'] === 'INICIO_PROGRAMA';
            $pauta = $item->pautas()->create([
                'id_spot' => $spot->id,
                'tanda_bloque' => $before ? 'INICIO_PROGRAMA' : 'FIN_PROGRAMA',
                'orden' => (int) $item->pautas()->reorder()
                    ->where('tanda_bloque', $before ? '=' : '!=', 'INICIO_PROGRAMA')->max('orden') + 1,
                'estado' => 'PAUTADO',
            ]);
            $this->finalizeScheduleEdit($item->parrilla);

            return $pauta;
        });

        return response()->json(['success' => true, 'pauta' => $pauta->load(['spot.cliente', 'itemParrilla.programa'])], 201);
    }

    public function cancelPauta(Request $request, PautaComercial $pauta)
    {
        $operator = $request->user();
        abort_unless($operator->canScheduleParrilla(), 403);
        DB::transaction(function () use ($pauta, $operator) {
            $this->lockScheduleWrites();
            $changed = PautaComercial::whereKey($pauta->id)->where('estado', 'PAUTADO')->update(['estado' => 'CANCELADO']);
            abort_if(!$changed && $pauta->fresh()?->estado !== 'CANCELADO', 409, 'La pauta ya no está pendiente.');
            if ($changed) {
                $this->invalidateScheduleApproval($pauta->itemParrilla->parrilla);
                AuditoriaSistema::create([
                    'id_usuario' => $operator->getKey(),
                    'tabla_afectada' => 'pauta_comercial',
                    'accion' => 'UPDATE_ESTADO',
                    'detalle' => "Pauta #{$pauta->id}: PAUTADO → CANCELADO",
                ]);
            }
        });

        return response()->json(['success' => true]);
    }

    // ==========================================
    // CU7: EMISIÓN REAL (AS-RUN LOG)
    // ==========================================
    public function getEmisiones()
    {
        return response()->json(EmisionRealLog::with(['itemParrilla.programa', 'materialVideo'])
            ->orderByRaw('COALESCE(hora_inicio_real, fecha_registro) DESC')->get());
    }

    public function conciliarEmision(Request $request)
    {
        $validated = $request->validate([
            'id_item_parrilla' => 'required|integer|exists:item_parrilla,id',
            'discrepancia_segundos' => 'nullable|integer',
            'estado_emision' => 'nullable|string',
            'observaciones' => 'nullable|string'
        ]);

        $now = Carbon::now();
        $emision = EmisionRealLog::create([
            'id_item_parrilla' => $validated['id_item_parrilla'],
            'id_material_video' => null,
            'hora_inicio_real' => $now->copy()->subMinutes(60),
            'hora_fin_real' => $now,
            'duracion_real_segundos' => 3600,
            'discrepancia_segundos' => $validated['discrepancia_segundos'] ?? 0,
            'estado_emision' => $validated['estado_emision'] ?? 'EMITIDO_CORRECTO',
            'operador_emision' => auth()->user()->nombre ?? 'Operador Master Grupo 12 SC',
            'observaciones' => $validated['observaciones'] ?? 'Conciliación legal de As-Run Log completada'
        ]);

        return response()->json(['success' => true, 'emision' => $emision]);
    }

    // ==========================================
    // CU8: REPORTES Y ESTADÍSTICAS
    // ==========================================
    public function getReporteGeneral()
    {
        $stats = [
            'total_usuarios' => Usuario::where('estado', 'ACTIVO')->count(),
            'total_programas' => Programa::where('estado', 'ACTIVO')->count(),
            'total_parrillas' => Parrilla::count(),
            'total_bloques' => ItemParrilla::count(),
            'materiales_listos' => MaterialVideo::where('estado', 'LISTO')->count(),
            'total_clientes' => ClientePublicitario::where('estado', 'ACTIVO')->count(),
            'total_spots' => SpotPublicitario::where('estado', 'ACTIVO')->count(),
            'total_pautas' => PautaComercial::count(),
            'emisiones_correctas' => EmisionRealLog::where('estado_emision', 'EMITIDO_CORRECTO')->count(),
            'total_pagos' => Pago::count(),
            'monto_recaudado_bob' => (float) Pago::where('estado', 'PAGADO')->where('moneda', 'BOB')
                ->where('metodo_pago', '!=', 'QR_SIMULADO')->sum('monto'),
            'metricas' => [
                'parrillas' => Parrilla::query()->selectRaw('estado, COUNT(*) AS cantidad')->groupBy('estado')->pluck('cantidad', 'estado'),
                'emisiones' => EmisionRealLog::query()->selectRaw('estado_emision, COUNT(*) AS cantidad')
                    ->groupBy('estado_emision')->pluck('cantidad', 'estado_emision'),
                'cobros' => Pago::query()->where('metodo_pago', '!=', 'QR_SIMULADO')
                    ->selectRaw('estado, COUNT(*) AS cantidad')->groupBy('estado')->pluck('cantidad', 'estado'),
                'archivos' => ArchivoParrilla::query()->selectRaw("COALESCE(qc->>'status', 'PENDIENTE') AS estado, COUNT(*) AS cantidad")
                    ->groupBy('estado')->pluck('cantidad', 'estado'),
            ],
        ];

        return response()->json($stats);
    }

    // ==========================================
    // MÓDULO PAGOFACIL (PAGOS QR / CLIENTE / SPOT)
    // ==========================================
    public function generarPagoQr(Request $request, PagoFacilService $pagoFacil)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $validated = $request->validate([
            'id_cliente' => 'required|integer|exists:cliente_publicitario,id,estado,ACTIVO',
            'id_spot' => 'nullable|integer|exists:spot_publicitario,id',
            'monto' => 'required|numeric|between:0.1,99999999.99|decimal:0,2',
            'concepto' => 'nullable|string|max:255',
            'moneda' => 'nullable|in:BOB',
        ]);
        if (isset($validated['id_spot'])) {
            abort_unless(SpotPublicitario::whereKey($validated['id_spot'])->where('id_cliente', $validated['id_cliente'])
                ->where('estado', 'ACTIVO')->exists(), 422, 'Selecciona un spot activo del cliente.');
        }

        $res = config('services.pagofacil.simulate_qr')
            ? $pagoFacil->generarQrSimulado($validated)
            : $pagoFacil->generarCobroQr($validated);
        return response()->json($res);
    }

    public function simularPagoQr(Request $request, string $transaccionId)
    {
        $operator = $request->user();
        abort_unless($operator->canScheduleParrilla(), 403);
        $pago = Pago::where('metodo_pago', 'QR_SIMULADO')->where('transaccion_id', $transaccionId)->firstOrFail();
        Pago::whereKey($pago->id)->where('estado', 'PENDIENTE')->update([
            'estado' => 'PAGADO',
            'fecha_pago' => now(),
            'datos_adicionales' => json_encode(['simulado_por' => $operator->getKey()], JSON_THROW_ON_ERROR),
        ]);
        $pago->refresh();
        abort_unless($pago->estado === 'PAGADO', 409, 'El cobro simulado ya no está pendiente.');

        return response()->json(['success' => true, 'pago' => $pago]);
    }

    public function createStripeCheckout(Request $request, StripeCheckoutService $stripe)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $data = $request->validate([
            'id_spot' => 'required|integer|exists:spot_publicitario,id',
            'concepto' => 'required|string|max:255',
            'request_id' => 'required|alpha_dash:ascii|min:32|max:64',
            'monto' => 'required|numeric|between:0.50,99999999.99|decimal:0,2',
            'moneda' => 'required|in:USD,BOB',
        ]);
        $spot = SpotPublicitario::with('cliente')->findOrFail($data['id_spot']);
        abort_unless($spot->activoParaCobro(), 422, 'Selecciona un spot y un cliente activos.');
        $pago = $stripe->create(
            $spot,
            $data['concepto'],
            $data['request_id'],
            (int) round($data['monto'] * 100),
            strtolower($data['moneda']),
        );

        return response()->json(['success' => true, 'pago' => $pago], 201);
    }

    public function handleStripeWebhook(Request $request, StripeCheckoutService $stripe)
    {
        $stripe->handleWebhook($request->getContent(), (string) $request->header('Stripe-Signature'));

        return response()->noContent();
    }

    public function consultarPagoQr(Request $request, string $transaccionId, PagoFacilService $pagoFacil)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $pago = Pago::where('metodo_pago', 'QR_PAGOFACIL')->where('transaccion_id', $transaccionId)->firstOrFail();
        return response()->json(['success' => true, 'values' => $pagoFacil->queryTransaction($pago->transaccion_id)]);
    }

    public function handlePagoFacilCallback(Request $request, PagoFacilService $pagoFacil)
    {
        $response = $pagoFacil->handleCallback($request->all());
        return response()->json($response);
    }

    public function confirmarPago(Request $request, string $transaccionId, PagoFacilService $pagoFacil, StripeCheckoutService $stripe)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $pago = Pago::where('transaccion_id', $transaccionId)->firstOrFail();
        if ($pago->metodo_pago === 'STRIPE') {
            $pago = $stripe->reconcile($pago);
        } elseif ($pago->metodo_pago === 'QR_PAGOFACIL') {
            $pagoFacil->queryTransaction($transaccionId);
            $pago->refresh();
        } elseif ($pago->metodo_pago === 'QR_SIMULADO') {
            abort(422, 'Usa el botón Marcar como pagado para este QR simulado.');
        }
        return response()->json(['success' => true, 'pago' => $pago]);
    }

    public function getPagos(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $filters = $request->validate(['id_cliente' => 'sometimes|integer|min:1']);
        return response()->json(Pago::with(['cliente', 'spot'])
            ->when(isset($filters['id_cliente']), fn ($query) => $query->where('id_cliente', $filters['id_cliente']))
            ->orderBy('id', 'desc')->get());
    }

    // ==========================================
    // INTEGRACIÓN API PLAYOUT (WEB)
    // ==========================================
    private function parrillaDeHoy()
    {
        return Parrilla::where('fecha', Carbon::today(self::TIMEZONE)->toDateString())
            ->where('canal_senial', self::CHANNEL)
            ->orderBy('id');
    }

    private function lockScheduleWrites(): void
    {
        DB::statement('LOCK TABLE parrilla IN SHARE ROW EXCLUSIVE MODE');
    }

    private function assertSlotAvailable(Parrilla $parrilla, Carbon $start, Carbon $end): void
    {
        abort_if($parrilla->estado === 'CERRADA', 409, 'La parrilla está cerrada.');
        abort_if($start->toDateString() !== $parrilla->fecha || !$end->gt($start), 422,
            'El horario debe empezar en la fecha de la parrilla y tener una duración positiva.');
        $this->assertEndsSameDay($start, $end);
        abort_if($parrilla->items()->where('estado', '!=', 'CANCELADO')
            ->where('hora_inicio', '<', $end->format('H:i:s'))
            ->where('hora_fin', '>', $start->format('H:i:s'))->exists(), 409,
            'El horario coincide con otro evento de la parrilla.');
    }

    private function assertEndsSameDay(Carbon $start, Carbon $end): void
    {
        abort_unless($start->isSameDay($end), 422,
            "El bloque cruza la medianoche en Bolivia. Inicia el {$start->format('d/m/Y')} a las {$start->format('H:i:s')} y termina el {$end->format('d/m/Y')} a las {$end->format('H:i:s')}. Acórtalo o adelanta el inicio para que termine antes de las 00:00.");
    }

    private function scheduleConflicts(Parrilla $parrilla, $spotsByItem): array
    {
        $errors = $warnings = [];
        $last = null;
        $lastEnd = null;
        foreach ($parrilla->items()->where('estado', '!=', 'CANCELADO')->get() as $block) {
            $start = Carbon::parse($parrilla->fecha . ' ' . $block->hora_inicio, self::TIMEZONE);
            $end = Carbon::parse($parrilla->fecha . ' ' . $block->hora_fin, self::TIMEZONE);
            if (!$end->gt($start)) {
                $errors[] = "Bloque #{$block->id}: el fin debe ser posterior al inicio.";
                continue;
            }
            $extraMs = $spotsByItem->get($block->id, 0);
            $end->addSeconds((int) ceil($extraMs / 1000));
            if (!$end->isSameDay($start)) {
                $errors[] = "Bloque #{$block->id}: la tanda supera el día de programación.";
            }
            if ($lastEnd && $start->lt($lastEnd)) {
                $errors[] = "Cruce de horarios entre los bloques #{$last->id} y #{$block->id}.";
            } elseif ($lastEnd && $start->gt($lastEnd)) {
                $gap = gmdate('H:i:s', (int) $lastEnd->diffInSeconds($start));
                $warnings[] = "Hueco de continuidad de {$lastEnd->format('H:i:s')} a {$start->format('H:i:s')} ({$gap}, hora de Bolivia).";
            }
            if (!$lastEnd || $end->gt($lastEnd)) {
                $last = $block;
                $lastEnd = $end;
            }
        }

        return [$errors, $warnings];
    }

    public function getPlayoutPlaylist()
    {
        return response()->json($this->compilePlayoutPlaylist());
    }

    private function compilePlayoutPlaylist(?int $scheduleId = null): array
    {
        $parrilla = ($scheduleId === null ? $this->parrillaDeHoy() : Parrilla::whereKey($scheduleId))->with([
            'items.ultimaValidacion',
            'items.pautas.spot.archivo',
            'items.pautas.spot.cliente',
            'items' => fn ($query) => $query->withCount(['pautas' => fn ($pautas) => $pautas->where('estado', 'PAUTADO')]),
            'items.programa.materiales' => fn ($query) => $query->where('estado', 'LISTO')->orderByDesc('id'),
        ])->first();

        $files = ArchivoParrilla::whereIn('ruta', $parrilla?->items->map(fn ($item) => $item->media_playout['file_path'] ?? null)->filter()->all() ?? [])
            ->get()->keyBy('ruta');
        $spots = SpotPublicitario::with('cliente')->whereIn('id', $parrilla?->items->map(fn ($item) => $item->media_playout['spot_id'] ?? null)->filter()->all() ?? [])
            ->get()->keyBy('id');
        $items = $parrilla?->items->flatMap(function (ItemParrilla $item) use ($files, $parrilla, $spots) {
            $material = $item->programa?->materiales->first();
            $media = $item->media_playout ?? [];
            $path = $media['file_path'] ?? $material?->ruta_servidor;
            $timing = $media['timing_mode'] ?? 'AUTO_FOLLOW';
            $duration = $media['duration_ms'] ?? (($material?->duracion_segundos ?? 0) * 1000);
            $plannedStart = Carbon::parse($parrilla->fecha . ' ' . $item->hora_inicio, self::TIMEZONE)->toIso8601String();
            $directSpotId = $media['spot_id'] ?? null;

            $segment = [
                'id' => $item->id,
                'title' => $media['title'] ?? $item->programa?->titulo ?? 'Bloque ' . $item->hora_inicio,
                'file_path' => $path,
                'duration_ms' => $this->effectiveDuration($media + ['duration_ms' => $duration]),
                'in_point_ms' => $media['in_point_ms'] ?? 0,
                'out_point_ms' => $media['out_point_ms'] ?? 0,
                'event_type' => $media['event_type'] ?? 'VIDEO',
                'tipo_emision' => $item->tipo_emision,
                'timing_mode' => $timing === 'MANUAL' ? 'MANUAL_CUE' : $timing,
                'scheduled_time' => $item->hora_inicio,
                'not_before' => $media['block_starts_at'] ?? ($media === [] ? $plannedStart : null),
                'scheduled_at' => $timing === 'HARD_START' ? $plannedStart : null,
                'scheduled_spots' => $item->pautas_count,
                'spot_id' => $directSpotId,
                'group_id' => $media['group_id'] ?? null,
                'program_title' => $media['program_title'] ?? $item->programa?->titulo,
                'cancelled' => $item->estado === 'CANCELADO',
                'status' => match (true) {
                    $item->estado === 'EMITIDO' => 'COMPLETED',
                    $directSpotId !== null && !$spots->get($directSpotId)?->vigenteEn($parrilla->fecha) => 'SKIPPED',
                    $item->estado === 'CANCELADO' || $files->get($path)?->bloqueadoPorQc() || in_array($item->ultimaValidacion?->resultado_qc, ['OBSERVADO', 'RECHAZADO_FALLA_AUDIO', 'RECHAZADO_FALLA_VIDEO', 'RECHAZADO_SIN_MATERIAL'], true) => 'SKIPPED',
                    !$this->playableMedia($path) || $duration <= 0 => 'MISSING',
                    default => 'READY',
                },
            ];
            $before = [];
            $after = [];
            $pautas = $item->pautas->sortBy([['orden', 'asc'], ['id', 'asc']]);
            foreach ($pautas as $pauta) {
                if (!in_array($pauta->estado, ['PAUTADO', 'EMITIDO'], true)) {
                    continue;
                }
                $spot = $pauta->spot;
                $isBefore = $pauta->tanda_bloque === 'INICIO_PROGRAMA';
                $entry = [
                    'id' => -$pauta->id,
                    'pauta_id' => $pauta->id,
                    'parent_item_id' => $item->id,
                    'title' => $spot->titulo_spot,
                    'file_path' => $spot->archivo?->ruta,
                    'duration_ms' => $spot->archivo?->duracion_ms ?? $spot->duracion_segundos * 1000,
                    'event_type' => 'COMMERCIAL',
                    'timing_mode' => 'AUTO_FOLLOW',
                    'scheduled_time' => $pauta->hora_estimada,
                    'not_before' => $segment['not_before'],
                    'group_id' => $segment['group_id'],
                    'program_title' => $segment['program_title'],
                    'cue_label' => ($isBefore ? 'Antes de ' : 'Después de ') . $segment['title'],
                    'status' => match (true) {
                        $pauta->estado === 'EMITIDO' => 'COMPLETED',
                        $segment['status'] === 'SKIPPED' || !$spot->vigenteEn($parrilla->fecha) || $spot->archivo?->bloqueadoPorQc() => 'SKIPPED',
                        !$this->playableMedia($spot->archivo?->ruta) => 'MISSING',
                        default => 'READY',
                    },
                ];
                if ($isBefore) $before[] = $entry;
                else $after[] = $entry;
            }
            if ($segment['scheduled_at'] && $segment['status'] === 'READY') {
                foreach ($before as &$spotEntry) {
                    if ($spotEntry['status'] !== 'READY') {
                        continue;
                    }
                    $spotEntry['scheduled_at'] = $segment['scheduled_at'];
                    $spotEntry['timing_mode'] = 'HARD_START';
                    $segment['timing_mode'] = 'AUTO_FOLLOW';
                    $segment['scheduled_at'] = null;
                    break;
                }
                unset($spotEntry);
            }
            return [...$before, $segment, ...$after];
        }) ?? collect();

        return [
            'playlist' => [
                'id' => $parrilla?->id,
                'name' => 'Parrilla de hoy',
                'date' => $parrilla?->fecha,
                'channel' => $parrilla?->canal_senial ?? self::CHANNEL,
                'status' => $parrilla?->estado,
                'total_items' => $items->count(),
            ],
            'items' => $items,
        ];
    }

    public function validatePlayoutParrilla()
    {
        return response()->json($this->playoutValidation($this->compilePlayoutPlaylist()));
    }

    private function playableMedia(?string $path): bool
    {
        if (!$path || !preg_match('~^(?:https?://|/(?!/))~i', $path)) {
            return false;
        }

        return !preg_match('~^/api/parrilla/media/([A-Za-z0-9]+\.(?:mp4|webm|ogg|ogv))$~', $path, $local)
            || Storage::disk('local')->exists('parrilla/' . $local[1]);
    }

    private function effectiveDuration(array $media): int
    {
        return empty($media['out_point_ms'])
            ? (int) $media['duration_ms']
            : (int) $media['out_point_ms'] - (int) ($media['in_point_ms'] ?? 0);
    }

    private function finalizeScheduleEdit(Parrilla $parrilla): void
    {
        if ($parrilla->estado === 'PUBLICADA') {
            $validation = $this->playoutValidation($this->compilePlayoutPlaylist($parrilla->id));
            abort_if($validation['errors'] !== [], 409, implode(' ', $validation['errors']));
        }
        $this->invalidateScheduleApproval($parrilla);
    }

    private function invalidateScheduleApproval(Parrilla $parrilla): void
    {
        if ($parrilla->estado === 'APROBADA') {
            $parrilla->update(['estado' => 'BORRADOR']);
        }
    }

    private function playoutValidation(array $playlist): array
    {
        $pending = $playlist['items']->reject(fn ($item) => ($item['cancelled'] ?? false) || $item['status'] === 'COMPLETED');
        $files = ArchivoParrilla::whereIn('ruta', $pending->pluck('file_path')->filter()->unique())->get()->keyBy('ruta');
        $errors = [];
        $warnings = [];

        foreach ($pending as $item) {
            $label = $item['title'];
            $path = $item['file_path'];
            $analysis = $files->get($path)?->qc;
            if (!$path && in_array($item['tipo_emision'] ?? null, ['VIVO', 'CADENA_OFICIAL'], true)) {
                $warnings[] = $label . ': requiere una fuente externa al monitor web.';
                continue;
            }
            if ($item['status'] === 'SKIPPED') {
                $errors[] = $label . ': bloqueado o pendiente de control técnico.';
                continue;
            }
            if (!$path || !preg_match('~^(?:https?://|/(?!/))~i', $path)) {
                $errors[] = $label . ': no tiene una ruta de video reproducible.';
                continue;
            }
            if (preg_match('~^/api/parrilla/media/([A-Za-z0-9]+\.(?:mp4|webm|ogg|ogv))$~', $path, $local)
                && !Storage::disk('local')->exists('parrilla/' . $local[1])) {
                $errors[] = $label . ': falta el archivo en el servidor.';
                continue;
            }
            if ($item['duration_ms'] <= 0) {
                $errors[] = $label . ': falta una duración válida.';
                continue;
            }
            if ($analysis === null) {
                $warnings[] = $label . ': sin resultado de QC para este archivo.';
            } elseif ($analysis['status'] === 'APROBADO_TECNICO' && array_key_exists('audio', $analysis) && $analysis['audio'] === null) {
                $warnings[] = $label . ': no tiene pista de audio.';
            }
        }

        if ($parrilla = Parrilla::find($playlist['playlist']['id'])) {
            $spotDurations = $playlist['items']->whereNotNull('parent_item_id')
                ->whereIn('status', ['READY', 'COMPLETED'])->groupBy('parent_item_id')
                ->map(fn ($spots) => $spots->sum('duration_ms'));
            [$conflicts, $gaps] = $this->scheduleConflicts($parrilla, $spotDurations);
            $errors = [...$errors, ...$conflicts];
            $warnings = [...$warnings, ...$gaps];
        }

        return [
            'has_schedule' => $playlist['playlist']['id'] !== null,
            'date' => $playlist['playlist']['date'],
            'pending' => $pending->count(),
            'errors' => $errors,
            'warnings' => $warnings,
        ];
    }

    public function getParrillaFiles(Request $request)
    {
        $filters = $request->validate(['q' => 'nullable|string|max:150', 'program_id' => 'nullable|integer|exists:programa,id']);
        $search = trim($filters['q'] ?? '');
        $programId = $filters['program_id'] ?? null;
        $ready = $request->boolean('ready');
        $stored = ArchivoParrilla::query()
            ->when($ready, fn ($query) => $query->whereRaw("qc->>'status' = ?", ['APROBADO_TECNICO']))
            ->when($programId, fn ($query) => $query->where('id_programa', $programId))
            ->when($search !== '', fn ($query) => $query->where('titulo', 'ILIKE', "%{$search}%"))
            ->orderBy('id')->when(!$programId, fn ($query) => $query->limit(100))->get()
            ->map(fn ($file) => [
                'id' => 'archivo:' . $file->id,
                'titulo' => $file->titulo,
                'ruta' => $file->ruta,
                'duracion_ms' => $file->duracion_ms,
                'origen' => 'Archivos subidos',
                'qc' => $file->qc,
                'disponible' => ($file->qc['status'] ?? null) === 'APROBADO_TECNICO',
            ]);
        $mam = MaterialVideo::query()
            ->when($ready || !$programId, fn ($query) => $query->where('estado', 'LISTO'))
            ->whereNotExists(ArchivoParrilla::query()->whereColumn('archivo_parrilla.ruta', 'material_video.ruta_servidor')->toBase())
            ->when($ready || !$programId, fn ($query) => $query->whereRaw('ruta_servidor ~* ?', ['^(https?://|/[^/])'])->where('duracion_segundos', '>', 0))
            ->when($programId, fn ($query) => $query->where('id_programa', $programId))
            ->when($search !== '', fn ($query) => $query->where('titulo_clip', 'ILIKE', "%{$search}%"))
            ->orderBy('id')->when(!$programId, fn ($query) => $query->limit(100))->get()
            ->map(fn ($file) => [
                'id' => 'mam:' . $file->id,
                'titulo' => $file->titulo_clip,
                'ruta' => $file->ruta_servidor,
                'duracion_ms' => $file->duracion_segundos * 1000,
                'origen' => 'MAM',
                'estado_mam' => $file->estado,
                'formato' => $file->formato,
                'resolucion' => $file->resolucion,
                'observaciones' => $file->observaciones,
                'disponible' => $file->estado === 'LISTO' && $file->duracion_segundos > 0
                    && preg_match('~^(?:https?://|/(?!/))~i', $file->ruta_servidor) === 1,
            ]);

        $files = $stored->concat($mam);
        if ($programId && $files->isNotEmpty()) {
            $routes = $files->pluck('ruta')->filter()->unique();
            $notesByRoute = ValidacionEmision::query()
                ->leftJoin('material_video', 'material_video.id', '=', 'validacion_emision.id_material_video')
                ->join('item_parrilla', 'item_parrilla.id', '=', 'validacion_emision.id_item_parrilla')
                ->whereNotNull('validacion_emision.observaciones')
                ->whereIn(DB::raw("COALESCE(material_video.ruta_servidor, item_parrilla.media_playout->>'file_path')"), $routes)
                ->orderByDesc('validacion_emision.id')
                ->get([DB::raw("COALESCE(material_video.ruta_servidor, item_parrilla.media_playout->>'file_path') AS ruta"), 'validacion_emision.observaciones'])
                ->unique('ruta')->keyBy('ruta');
            $files = $files->map(fn ($file) => $file + ['nota_qc' => $notesByRoute->get($file['ruta'])?->observaciones]);
        }
        return response()->json($programId ? $files->values() : $files->sortBy('titulo')->take(100)->values());
    }

    public function getQualityFiles(Request $request)
    {
        $data = $request->validate([
            'q' => 'nullable|string|max:150',
            'program_id' => 'nullable|integer',
            'qc_status' => 'nullable|in:PENDIENTE,OBSERVADO,APROBADO_TECNICO,RECHAZADO',
            'month' => 'nullable|date_format:Y-m',
            'page' => 'nullable|integer|min:1',
        ]);
        $files = ArchivoParrilla::with(['programa:id,titulo', 'spots:id,id_archivo_parrilla,titulo_spot'])
            ->when($data['program_id'] ?? null, fn ($query, $id) => $query->where('id_programa', $id))
            ->when($data['qc_status'] ?? null, fn ($query, $status) =>
                $query->whereRaw("COALESCE(qc->>'status', 'PENDIENTE') = ?", [$status]))
            ->when(trim($data['q'] ?? '') !== '', fn ($query) => $query->where('titulo', 'ILIKE', '%' . trim($data['q']) . '%'));

        if (!$request->boolean('mam')) {
            return response()->json($files->orderByDesc('id')->limit(100)->get());
        }

        $months = ArchivoParrilla::query()
            ->selectRaw("TO_CHAR(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/La_Paz', 'YYYY-MM') AS month, COUNT(*) AS count")
            ->groupBy('month')->orderByDesc('month')->get();
        if ($month = $data['month'] ?? null) {
            $start = Carbon::createFromFormat('!Y-m', $month, self::TIMEZONE);
            $files->where('created_at', '>=', $start->copy()->utc())
                ->where('created_at', '<', $start->copy()->addMonth()->utc());
        }
        $page = $files->orderByDesc('created_at')->orderByDesc('id')->paginate(30, ['*'], 'page', $data['page'] ?? 1);

        return response()->json([
            'files' => $page->items(),
            'months' => $months,
            'total' => $page->total(),
            'pages' => $page->lastPage(),
        ]);
    }

    public function updateMediaProgram(Request $request, ArchivoParrilla $archivo)
    {
        abort_unless($request->user('sanctum')?->canIngestMedia(), 403, 'Los vínculos de archivos corresponden a Contenidos.');
        $data = $request->validate(['program_id' => 'present|nullable|integer|exists:programa,id']);

        $file = DB::transaction(function () use ($request, $archivo, $data) {
            $file = ArchivoParrilla::query()->lockForUpdate()->findOrFail($archivo->id);
            $oldProgram = $file->id_programa;
            $file->update(['id_programa' => $data['program_id']]);
            $material = MaterialVideo::where('ruta_servidor', $file->ruta)
                ->where(fn ($query) => $query->where('codigo_material', 'MAM-QC-' . $file->id)
                    ->orWhere('id_programa', $oldProgram))->first();
            if ($material) {
                $material->update(['id_programa' => $file->id_programa]);
            } else {
                $this->registerMamFile($file, $request->user('sanctum')->getKey());
            }

            return $file;
        });

        return response()->json($file->load(['programa:id,titulo', 'spots:id,id_archivo_parrilla,titulo_spot']));
    }

    public function analyzeQualityFile(Request $request, ArchivoParrilla $archivo, MediaQualityCheck $quality)
    {
        abort_unless($request->user('sanctum')?->canIngestMedia(), 403, 'El control de archivos corresponde a Contenidos.');
        if ($request->header('Accept') !== 'application/x-ndjson') {
            return response()->json($this->runQualityAnalysis($archivo, $quality));
        }

        return response()->stream(function () use ($archivo, $quality) {
            $send = static function (array $event): void {
                echo json_encode($event, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR) . "\n";
                if (ob_get_level() > 0) {
                    ob_flush();
                }
                flush();
            };
            $progress = static fn (int $percent, string $stage) => $send([
                'type' => 'progress', 'percent' => $percent, 'stage' => $stage,
            ]);

            try {
                $progress(25, 'checking');
                $file = $this->runQualityAnalysis($archivo, $quality, $progress);
                $send(['type' => 'done', 'file' => $file]);
            } catch (\Throwable $error) {
                report($error);
                $send(['type' => 'error']);
            }
        }, 200, [
            'Content-Type' => 'application/x-ndjson; charset=UTF-8',
            'Cache-Control' => 'no-cache, no-transform',
            'X-Accel-Buffering' => 'no',
        ]);
    }

    public function approveQualityFile(Request $request, ArchivoParrilla $archivo)
    {
        $operator = $request->user('sanctum');
        abort_unless($operator?->canIngestMedia(), 403, 'La aprobación de archivos corresponde a Contenidos.');
        $data = $request->validate(['duration_ms' => 'required|integer|min:1|max:86400000']);

        $file = DB::transaction(function () use ($archivo, $operator, $data) {
            $file = ArchivoParrilla::query()->lockForUpdate()->findOrFail($archivo->id);
            $analysis = $file->qc ?? [];
            abort_if(($analysis['status'] ?? null) === 'RECHAZADO', 409, 'Ingesta una versión corregida del archivo rechazado.');
            if (($analysis['status'] ?? null) === 'APROBADO_TECNICO') {
                return $file;
            }
            abort_unless($this->playableMedia($file->ruta), 422, 'El archivo no está disponible para revisar.');
            $file->update([
                'duracion_ms' => $data['duration_ms'],
                'qc' => array_replace($analysis, [
                    'status' => 'APROBADO_TECNICO',
                    'duration_ms' => $data['duration_ms'],
                    'manual_approval' => [
                        'author' => trim($operator->nombre . ' ' . $operator->apellidos),
                        'user_id' => $operator->getKey(),
                        'approved_at' => now()->toIso8601String(),
                    ],
                ]),
            ]);
            $this->syncMamTechnicalFields($file);

            return $file;
        });

        return response()->json($file->load(['programa:id,titulo', 'spots:id,id_archivo_parrilla,titulo_spot']));
    }

    public function updateQualityNote(Request $request, ArchivoParrilla $archivo)
    {
        $operator = $request->user('sanctum');
        abort_unless($operator?->canIngestMedia(), 403, 'El control de archivos corresponde a Contenidos.');
        $data = $request->validate([
            'observacion' => 'present|nullable|string|max:2000',
            'rechazar' => 'sometimes|boolean',
        ]);
        $text = trim($data['observacion'] ?? '');
        $reject = (bool) ($data['rechazar'] ?? false);
        abort_if($reject && $text === '', 422, 'Escribe el motivo del rechazo.');

        $file = DB::transaction(function () use ($archivo, $operator, $text, $reject) {
            $file = ArchivoParrilla::query()->lockForUpdate()->findOrFail($archivo->id);
            $analysis = $file->qc ?? ['status' => 'PENDIENTE', 'issues' => []];
            $field = $reject ? 'rejection' : 'operator_note';
            if ($text === '') {
                unset($analysis[$field]);
            } else {
                $analysis[$field] = [
                    'text' => $text,
                    'author' => trim($operator->nombre . ' ' . $operator->apellidos),
                    'user_id' => $operator->getKey(),
                    'updated_at' => now()->toIso8601String(),
                ];
            }
            if ($reject) {
                $analysis['status'] = 'RECHAZADO';
            }
            $file->update(['qc' => $analysis]);
            if ($reject) {
                $this->syncMamTechnicalFields($file);
            }

            return $file;
        });

        return response()->json($file->load(['programa:id,titulo', 'spots:id,id_archivo_parrilla,titulo_spot']));
    }

    private function runQualityAnalysis(ArchivoParrilla $archivo, MediaQualityCheck $quality, ?callable $progress = null): ArchivoParrilla
    {
        $result = $quality->inspect($archivo->ruta, $progress ? fn () => $progress(50, 'reading') : null);
        if ($progress) {
            $progress(75, 'saving');
        }
        $file = DB::transaction(function () use ($archivo, $result) {
            $file = ArchivoParrilla::query()->lockForUpdate()->findOrFail($archivo->id);
            if (isset($file->qc['operator_note'])) {
                $result['operator_note'] = $file->qc['operator_note'];
            }
            if ($result['status'] === 'PENDIENTE' && ($file->qc['status'] ?? null) === 'APROBADO_TECNICO'
                && isset($file->qc['manual_approval'])) {
                return $file;
            }
            $technicalPass = $result['status'] === 'APROBADO_TECNICO';
            if (isset($file->qc['rejection'])) {
                $result['rejection'] = $file->qc['rejection'];
                $result['status'] = 'RECHAZADO';
            }
            $file->update(['qc' => $result] + ($technicalPass
                ? ['duracion_ms' => $result['duration_ms']] : []));
            $this->syncMamTechnicalFields($file);

            return $file;
        });

        return $file->load(['programa:id,titulo', 'spots:id,id_archivo_parrilla,titulo_spot']);
    }

    public function storeParrillaFile(Request $request, MediaQualityCheck $quality)
    {
        abort_unless($request->user('sanctum')?->canIngestMedia(), 403, 'La ingesta de archivos corresponde a Contenidos.');
        $data = $request->validate([
            'video' => 'required|file|mimetypes:video/mp4,video/webm,video/ogg|max:512000',
            'title' => 'required|string|max:255',
            'duration_ms' => 'nullable|integer|min:1|max:86400000',
            'program_id' => 'nullable|integer|exists:programa,id',
        ]);
        $path = $data['video']->store('parrilla', 'local');
        abort_unless($path, 500, 'No se pudo guardar el video.');

        try {
            $route = '/api/parrilla/media/' . basename($path);
            $result = $quality->inspect($route);
            $file = DB::transaction(function () use ($request, $data, $route, $result) {
                $file = ArchivoParrilla::create([
                    'titulo' => $data['title'],
                    'ruta' => $route,
                    'duracion_ms' => $result['status'] === 'APROBADO_TECNICO' ? $result['duration_ms'] : ($data['duration_ms'] ?? 0),
                    'id_programa' => $data['program_id'] ?? null,
                    'qc' => $result,
                ]);
                if ($file->id_programa) {
                    $this->registerMamFile($file, $request->user('sanctum')->getKey());
                }

                return $file;
            });
            return response()->json(['id' => 'archivo:' . $file->id, 'origen' => 'Archivos subidos'] + $file->toArray(), 201);
        } catch (\Throwable $error) {
            Storage::disk('local')->delete($path);
            throw $error;
        }
    }

    private function registerMamFile(ArchivoParrilla $file, int $userId): void
    {
        MaterialVideo::create([
            'id_programa' => $file->id_programa,
            'codigo_material' => 'MAM-QC-' . $file->id,
            'titulo_clip' => Str::limit($file->titulo, 150, ''),
            'ruta_servidor' => $file->ruta,
            'id_responsable' => $userId,
            'fecha_ingesta' => now(),
        ] + $this->mamTechnicalFields($file));
    }

    private function mamTechnicalFields(ArchivoParrilla $file): array
    {
        $analysis = $file->qc ?? ['status' => 'PENDIENTE'];
        $video = $analysis['video'] ?? [];
        return [
            'formato' => strtoupper(pathinfo($file->ruta, PATHINFO_EXTENSION) . '_' . ($video['codec_name'] ?? 'PENDIENTE')),
            'resolucion' => isset($video['width'], $video['height']) ? "{$video['width']}x{$video['height']}" : 'PENDIENTE',
            'duracion_segundos' => (int) round(($analysis['duration_ms'] ?? $file->duracion_ms) / 1000),
            'estado' => match ($analysis['status']) {
                'APROBADO_TECNICO' => 'LISTO',
                'OBSERVADO', 'RECHAZADO' => 'CUARENTENA',
                default => 'INGESTADO',
            },
            'observaciones' => implode(' ', $analysis['issues'] ?? []),
        ];
    }

    private function syncMamTechnicalFields(ArchivoParrilla $file): void
    {
        MaterialVideo::where('ruta_servidor', $file->ruta)
            ->where('codigo_material', 'MAM-QC-' . $file->id)
            ->whereIn('estado', ['INGESTADO', 'LISTO', 'CUARENTENA'])
            ->update($this->mamTechnicalFields($file));
    }

    public function addParrillaBlock(Request $request)
    {
        abort_unless($request->user('sanctum')?->canScheduleParrilla(), 403, 'Solo Programación y Administración pueden armar la Parrilla.');
        $data = $request->validate([
            'program_title' => 'nullable|required_without:program_id|string|max:200',
            'program_id' => 'nullable|integer|exists:programa,id,estado,ACTIVO',
            'scheduled_time' => 'nullable|date_format:H:i',
            'entries' => 'required|array|min:1|max:100',
            'entries.*.file_id' => ['required', 'regex:/^(archivo|mam|spot):[1-9][0-9]{0,17}$/'],
            'entries.*.event_type' => 'required|in:VIDEO,COMMERCIAL',
        ]);

        $program = isset($data['program_id']) ? Programa::findOrFail($data['program_id']) : null;
        $title = $program?->titulo ?? $data['program_title'] ?? null;
        $entries = collect($data['entries']);
        abort_if($program && !$entries->contains(fn ($entry) => $entry['event_type'] === 'VIDEO' && !str_starts_with($entry['file_id'], 'spot:')), 422,
            'Agrega al menos un segmento de programa.');
        $stored = ArchivoParrilla::query()
            ->whereIn('id', $entries->pluck('file_id')->filter(fn ($id) => str_starts_with($id, 'archivo:'))->map(fn ($id) => substr($id, 8)))
            ->get()->keyBy('id');
        $mam = MaterialVideo::where('estado', 'LISTO')
            ->whereIn('id', $entries->pluck('file_id')->filter(fn ($id) => str_starts_with($id, 'mam:'))->map(fn ($id) => substr($id, 4)))
            ->get()->keyBy('id');
        $spots = SpotPublicitario::with(['archivo', 'cliente'])->where('estado', 'ACTIVO')
            ->whereIn('id', $entries->pluck('file_id')->filter(fn ($id) => str_starts_with($id, 'spot:'))->map(fn ($id) => substr($id, 5)))
            ->get()->keyBy('id');
        $group = (string) Str::uuid();
        $date = Carbon::today(self::TIMEZONE)->toDateString();
        $items = $entries->values()->map(function (array $entry, int $index) use ($stored, $mam, $spots, $title, $group, $data, $program, $date) {
            [$source, $id] = explode(':', $entry['file_id']);
            $spot = $source === 'spot' ? $spots->get($id) : null;
            abort_if($source === 'spot' && !$spot?->vigenteEn($date), 422, 'El spot o su cliente no está activo, o el spot está fuera de vigencia.');
            $file = match ($source) {
                'archivo' => $stored->get($id),
                'mam' => $mam->get($id),
                'spot' => $spot?->archivo,
            };
            abort_unless($file, 422, 'Un archivo o spot ya no está disponible.');
            abort_if($source !== 'mam' && ($file->qc['status'] ?? null) !== 'APROBADO_TECNICO', 422,
                'Uno de los archivos necesita aprobar el control técnico.');

            return [
                'title' => $spot?->titulo_spot ?? $file->titulo ?? $file->titulo_clip,
                'file_path' => $file->ruta ?? $file->ruta_servidor,
                'duration_ms' => $file->duracion_ms ?? ($file->duracion_segundos * 1000),
                'event_type' => $spot ? 'COMMERCIAL' : $entry['event_type'],
                'spot_id' => $spot?->id,
                'scheduled_time' => $index === 0 ? ($data['scheduled_time'] ?? null) : null,
                'group_id' => $group,
                'program_title' => $title,
                'program_id' => $program?->id,
                'timing_mode' => $index === 0 ? 'HARD_START' : 'AUTO_FOLLOW',
                'start_mode' => $index === 0 ? (empty($data['scheduled_time']) ? 'NOW' : 'SCHEDULED') : null,
            ];
        });

        $start = empty($data['scheduled_time']) ? Carbon::now(self::TIMEZONE)->startOfSecond()
            : Carbon::parse($date . ' ' . $data['scheduled_time'], self::TIMEZONE);
        $seconds = $items->sum(fn ($item) => (int) ceil($item['duration_ms'] / 1000));
        $this->assertEndsSameDay($start, $start->copy()->addSeconds($seconds));

        $request->merge(['items' => $items->all()]);
        return $this->savePlayoutItems($request, false)->setStatusCode(201);
    }

    public function uploadPlayoutMedia(Request $request, MediaQualityCheck $quality)
    {
        abort_unless($request->user('sanctum')?->canScheduleParrilla(), 403);
        $request->validate(['scheduled_time' => 'nullable|date_format:H:i']);
        $file = $this->storeParrillaFile($request, $quality)->getData(true);
        if ($file['qc']['status'] !== 'APROBADO_TECNICO') {
            return response()->json(['message' => 'El archivo quedó en Control de calidad para revision.', 'qc' => $file['qc']], 422);
        }
        $request->merge(['items' => [[
            'title' => $file['titulo'],
            'file_path' => $file['ruta'],
            'duration_ms' => $file['duracion_ms'],
            'scheduled_time' => $request->input('scheduled_time'),
            'event_type' => 'VIDEO',
            'timing_mode' => 'AUTO_FOLLOW',
        ]]]);

        return $this->savePlayoutItems($request, false)->setStatusCode(201);
    }

    public function getPlayoutMedia(string $file)
    {
        $disk = \Illuminate\Support\Facades\Storage::disk('local');
        $path = 'parrilla/' . $file;
        abort_unless($disk->exists($path), 404);

        return response()->file($disk->path($path), [
            'Content-Type' => $disk->mimeType($path),
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function replacePlayoutPlaylist(Request $request)
    {
        abort_unless($request->user('sanctum')?->canScheduleParrilla(), 403);
        return $this->savePlayoutItems($request, true);
    }

    public function addPlayoutItem(Request $request)
    {
        abort_unless($request->user('sanctum')?->canScheduleParrilla(), 403);
        if (!$request->has('items') && $request->has('item')) {
            $request->merge(['items' => [$request->input('item')]]);
        }
        return $this->savePlayoutItems($request, false);
    }

    private function savePlayoutItems(Request $request, bool $replace)
    {
        $data = $request->validate([
            'items' => 'required|array|list|min:1',
            'items.*.title' => 'required|string|max:255',
            'items.*.file_path' => ['required', 'string', 'max:2048', 'regex:~^(?:https?://|/(?!/))~i'],
            'items.*.duration_ms' => 'required|integer|min:1|max:86400000',
            'items.*.event_type' => 'nullable|in:VIDEO,COMMERCIAL',
            'items.*.timing_mode' => 'nullable|in:AUTO_FOLLOW,HARD_START,MANUAL,MANUAL_CUE',
            'items.*.start_mode' => 'nullable|in:NOW,SCHEDULED',
            'items.*.scheduled_time' => 'nullable|required_if:items.*.start_mode,SCHEDULED|date_format:H:i,H:i:s',
            'items.*.group_id' => 'nullable|uuid',
            'items.*.program_title' => 'nullable|string|max:200',
            'items.*.program_id' => 'nullable|integer|exists:programa,id,estado,ACTIVO',
            'items.*.spot_id' => 'nullable|integer|exists:spot_publicitario,id',
            'items.*.in_point_ms' => 'nullable|integer|min:0',
            'items.*.out_point_ms' => 'nullable|integer|min:0',
        ]);

        $created = DB::transaction(function () use ($data, $request, $replace) {
            $this->lockScheduleWrites();
            $parrilla = $this->parrillaDeHoy()->first() ?? Parrilla::create([
                'fecha' => Carbon::today(self::TIMEZONE)->toDateString(),
                'canal_senial' => self::CHANNEL,
                'descripcion' => 'Parrilla de hoy',
                'id_programador' => $request->user('sanctum')->getKey(),
                'estado' => 'BORRADOR',
                'fecha_creacion' => Carbon::now(self::TIMEZONE),
            ]);

            if ($replace) {
                $this->deleteParrillaItems($parrilla);
            }

            $now = Carbon::now(self::TIMEZONE)->startOfSecond();
            $spotIds = collect($data['items'])->pluck('spot_id')->filter()->unique();
            $spots = SpotPublicitario::with('cliente')->whereIn('id', $spotIds)->get()->keyBy('id');
            abort_if($spotIds->contains(fn ($id) => !$spots->get($id)?->vigenteEn($parrilla->fecha)), 422,
                'El spot o su cliente no está activo, o el spot está fuera de vigencia.');
            $last = $parrilla->items()->where('estado', '!=', 'CANCELADO')->max('hora_fin');
            $start = $last ? Carbon::parse($parrilla->fecha . ' ' . $last, self::TIMEZONE)->max($now) : $now->copy();
            $blockStartsAt = null;
            $items = collect($data['items'])->map(function (array $media, int $index) use ($parrilla, $now, &$start, &$blockStartsAt) {
                $mode = $media['start_mode'] ?? null;
                $scheduledTime = $media['scheduled_time'] ?? null;
                abort_if($mode !== null && $index !== 0, 422, 'El modo de inicio solo se aplica al primer evento del bloque.');
                abort_if(($media['timing_mode'] ?? null) === 'HARD_START' && !$scheduledTime && $mode !== 'NOW', 422,
                    'Un evento de hora fija requiere un horario.');
                if ($mode === 'NOW') {
                    abort_unless($parrilla->estado === 'PUBLICADA', 409, 'Publica la parrilla antes de iniciar un bloque ahora.');
                    $start = $now->copy();
                } elseif ($scheduledTime) {
                    $scheduled = Carbon::parse($parrilla->fecha . ' ' . $scheduledTime, self::TIMEZONE);
                    abort_if($index > 0 && $scheduled->lt($start), 409, 'Los eventos deben seguir el orden de salida.');
                    $start = $scheduled;
                }
                abort_if($start->lt($now), 422, 'La hora programada ya pasó.');
                if ($mode !== null) {
                    $blockStartsAt = $start->toIso8601String();
                    $media['timing_mode'] = 'HARD_START';
                }
                if ($blockStartsAt || $scheduledTime) {
                    $media['block_starts_at'] = $scheduledTime ? $start->toIso8601String() : $blockStartsAt;
                }

                $effectiveMs = $this->effectiveDuration($media);
                abort_if($effectiveMs <= 0 || $effectiveMs > 86400000, 422, 'El punto de salida debe ser posterior al punto de entrada.');
                $media['duration_ms'] = $effectiveMs;
                $duration = (int) ceil($effectiveMs / 1000);
                $end = $start->copy()->addSeconds($duration);
                $this->assertSlotAvailable($parrilla, $start, $end);

                $item = $parrilla->items()->create([
                    'id_programa' => $media['program_id'] ?? null,
                    'hora_inicio' => $start->format('H:i:s'),
                    'hora_fin' => $end->format('H:i:s'),
                    'tipo_emision' => 'GRABADO',
                    'estado' => 'PROGRAMADO',
                    'media_playout' => $media,
                ]);

                $start = $end;
                return ['id' => $item->id, 'scheduled_time' => $item->hora_inicio] + $media;
            });
            $this->finalizeScheduleEdit($parrilla);

            return $items;
        });

        return response()->json(['success' => true, 'items' => $created]);
    }

    private function deleteParrillaItems(Parrilla $parrilla, ?int $id = null): void
    {
        abort_if($parrilla->estado === 'CERRADA', 409, 'La parrilla está cerrada.');
        $items = $parrilla->items()->when($id !== null, fn ($query) => $query->whereKey($id));
        if ($id === null) {
            $items->whereIn('estado', ['PROGRAMADO', 'AJUSTADO']);
        }
        $locked = (clone $items)->lockForUpdate()->get();
        abort_if($id !== null && $locked->isEmpty(), 404, 'El evento no existe en esta parrilla.');
        abort_if($locked->contains(fn ($item) => in_array($item->estado, ['EN_CURSO', 'EMITIDO', 'CANCELADO'], true)), 409,
            'El evento ya forma parte del historial operativo.');
        abort_if((clone $items)->where(fn ($query) => $query
            ->has('validaciones')->orHas('pautas')->orHas('emisionesReales'))->exists(), 409,
            'La selección contiene bloques vinculados con Control de calidad, Pautas o Bitácora.');
        if ($parrilla->items()->whereKey($locked->modelKeys())->delete()) {
            $this->invalidateScheduleApproval($parrilla);
        }

        $anchor = $id === null ? [] : ($locked->first()->media_playout ?? []);
        if (($anchor['timing_mode'] ?? null) === 'HARD_START' && !empty($anchor['group_id'])) {
            $next = $parrilla->items()->where('media_playout->group_id', $anchor['group_id'])
                ->whereIn('estado', ['PROGRAMADO', 'AJUSTADO'])->first();
            if ($next) {
                $next->update(['media_playout' => array_replace($next->media_playout, ['timing_mode' => 'HARD_START'])]);
            }
        }
    }

    public function deletePlayoutItem(Request $request, int $id)
    {
        abort_unless($request->user('sanctum')?->canScheduleParrilla(), 403);
        DB::transaction(function () use ($id) {
            $this->lockScheduleWrites();
            $this->deleteParrillaItems($this->parrillaDeHoy()->firstOrFail(), $id);
        });

        return response()->json(['success' => true]);
    }

    public function clearPlayoutPlaylist(Request $request)
    {
        abort_unless($request->user('sanctum')?->canScheduleParrilla(), 403);
        DB::transaction(function () {
            $this->lockScheduleWrites();
            if ($parrilla = $this->parrillaDeHoy()->first()) {
                $this->deleteParrillaItems($parrilla);
            }
        });

        return response()->json(['success' => true]);
    }

    public function recordPlayoutCompletion(Request $request)
    {
        abort_unless($request->user()->canScheduleParrilla(), 403);
        $data = $request->validate([
            'item_id' => 'required_without:pauta_id|prohibits:pauta_id|integer|min:1',
            'pauta_id' => 'required_without:item_id|prohibits:item_id|integer|min:1',
            'started_at' => 'required_unless:disposition,FALLA_TECNICA|nullable|date|before_or_equal:now',
            'file_path' => 'nullable|string|max:2048',
            'duration_ms' => 'required|integer|min:0|max:86400000',
            'disposition' => 'nullable|in:EMITIDO_CORRECTO,DESPLAZADO,FALLA_TECNICA',
        ]);

        DB::transaction(function () use ($request, $data) {
            $pauta = isset($data['pauta_id'])
                ? PautaComercial::with('spot.archivo')->lockForUpdate()->findOrFail($data['pauta_id'])
                : null;
            $item = ItemParrilla::query()->lockForUpdate()->findOrFail($pauta?->id_item_parrilla ?? $data['item_id']);
            if (($pauta?->estado ?? $item->estado) === 'EMITIDO') {
                return;
            }
            abort_unless(in_array($item->parrilla->estado, ['PUBLICADA', 'CERRADA'], true), 409, 'La parrilla aún no se ha publicado.');
            abort_if($item->estado === 'CANCELADO' || ($pauta && $pauta->estado !== 'PAUTADO'), 409, 'El evento fue cancelado.');
            $seconds = (int) round($data['duration_ms'] / 1000);
            $media = $item->media_playout ?? [];
            $material = !$pauta && $item->id_programa
                ? $item->programa?->materiales()->where('estado', 'LISTO')->latest('id')->first()
                : null;
            $planned = $pauta
                ? ($pauta->spot->archivo?->duracion_ms ?? $pauta->spot->duracion_segundos * 1000)
                : $this->effectiveDuration($media + ['duration_ms' => ($material?->duracion_segundos ?? 0) * 1000]);
            $path = $data['file_path'] ?? ($pauta ? $pauta->spot->archivo?->ruta : ($media['file_path'] ?? $material?->ruta_servidor));
            $start = isset($data['started_at']) ? Carbon::parse($data['started_at'])->setTimezone(self::TIMEZONE) : null;
            $end = Carbon::now(self::TIMEZONE);
            $disposition = $data['disposition'] ?? 'EMITIDO_CORRECTO';
            $note = match ($disposition) {
                'FALLA_TECNICA' => $start ? 'Falla del video durante la reproducción.' : 'El video falló antes de iniciar la reproducción.',
                'DESPLAZADO' => 'Reproducción interrumpida en el monitor web.',
                default => 'Reproducción completada en el monitor web.',
            };

            $item->emisionesReales()->create([
                'id_pauta_comercial' => $pauta?->id,
                'id_material_video' => $material && $material->ruta_servidor === $path ? $material->id : null,
                'ruta_archivo' => $path,
                'hora_inicio_real' => $start,
                'hora_fin_real' => $end,
                'duracion_real_segundos' => $seconds,
                'discrepancia_segundos' => $planned ? $seconds - (int) round($planned / 1000) : 0,
                'estado_emision' => $disposition,
                'operador_emision' => $request->user()->nombre,
                'observaciones' => $note,
                'fecha_registro' => $end,
            ]);
            ($pauta ?? $item)->update(['estado' => 'EMITIDO']);
        });

        return response()->json(['success' => true]);
    }

    private function auditQuery(Request $request)
    {
        $filters = $request->validate([
            'startDate' => 'nullable|date_format:Y-m-d',
            'endDate' => 'nullable|date_format:Y-m-d',
            'search' => 'nullable|string|max:150',
            'status' => 'nullable|string|max:40',
        ]);
        $query = EmisionRealLog::with(['itemParrilla.programa', 'materialVideo', 'pauta.spot.archivo']);

        if ($start = $filters['startDate'] ?? null) {
            $query->whereRaw('COALESCE(hora_inicio_real, fecha_registro) >= ?', [$start . ' 00:00:00']);
        }
        if ($end = $filters['endDate'] ?? null) {
            $query->whereRaw('COALESCE(hora_inicio_real, fecha_registro) < ?', [Carbon::parse($end, self::TIMEZONE)->addDay()->startOfDay()]);
        }
        if ($search = trim($filters['search'] ?? '')) {
            $term = "%{$search}%";
            $query->where(function ($query) use ($term) {
                $query->whereHas('itemParrilla', fn ($items) => $items
                    ->whereRaw("media_playout->>'title' ILIKE ?", [$term])
                    ->orWhereRaw("media_playout->>'program_title' ILIKE ?", [$term])
                    ->orWhereRaw("media_playout->>'file_path' ILIKE ?", [$term])
                    ->orWhereHas('programa', fn ($programs) => $programs->where('titulo', 'ILIKE', $term)))
                    ->orWhereHas('materialVideo', fn ($material) => $material->where('ruta_servidor', 'ILIKE', $term))
                    ->orWhere('ruta_archivo', 'ILIKE', $term)
                    ->orWhereHas('pauta.spot', fn ($spots) => $spots
                        ->where('titulo_spot', 'ILIKE', $term)
                        ->orWhereHas('archivo', fn ($files) => $files->where('ruta', 'ILIKE', $term)))
                    ->orWhere('operador_emision', 'ILIKE', $term);
            });
        }
        if (($status = $filters['status'] ?? null) && $status !== 'ALL') {
            $states = match ($status) {
                'PLAYED_SUCCESS' => ['EMITIDO_CORRECTO'],
                'FILE_CORRUPT_OR_MISSING' => ['FALLA_TECNICA', 'NO_EMITIDO'],
                'INTERRUPTED' => ['CORTE_ENERGIA', 'INTERRUPCION_NOTICIOSA'],
                default => [$status],
            };
            $query->whereIn('estado_emision', $states);
        }

        return $query->orderByRaw('COALESCE(hora_inicio_real, fecha_registro) DESC')->orderByDesc('id');
    }

    private function auditEntry(EmisionRealLog $em): array
    {
        $item = $em->itemParrilla;
        $media = $item?->media_playout ?? [];
        $spot = $em->pauta?->spot;
        $status = $em->estado_emision;

        return [
            'id' => $em->id,
            'item_id' => $em->id_item_parrilla,
            'pauta_id' => $em->id_pauta_comercial,
            'spot_id' => $spot?->id ?? $media['spot_id'] ?? null,
            'title' => $spot?->titulo_spot ?? $media['title'] ?? $item?->programa?->titulo ?? 'Emisión en continuidad',
            'program_title' => $media['program_title'] ?? $item?->programa?->titulo,
            'file_path' => $em->ruta_archivo ?? ($spot ? $spot->archivo?->ruta : ($media['file_path'] ?? $em->materialVideo?->ruta_servidor)),
            'event_type' => $spot ? 'COMMERCIAL' : ($media['event_type'] ?? 'VIDEO'),
            'planned_start' => $em->pauta ? $em->pauta->hora_estimada : $item?->hora_inicio,
            'started_at' => $em->hora_inicio_real ? Carbon::parse($em->hora_inicio_real, 'America/La_Paz')->toIso8601String() : null,
            'ended_at' => $em->hora_fin_real ? Carbon::parse($em->hora_fin_real, 'America/La_Paz')->toIso8601String() : null,
            'planned_duration_ms' => ($em->duracion_real_segundos - $em->discrepancia_segundos) * 1000,
            'actual_duration_ms' => $em->duracion_real_segundos * 1000,
            'discrepancy_ms' => $em->discrepancia_segundos * 1000,
            'broadcast_status' => $status,
            'status' => $status === 'EMITIDO_CORRECTO' ? 'SUCCESS' : ($status === 'NO_EMITIDO' ? 'SKIPPED' : 'ERROR'),
            'operator' => $em->operador_emision,
            'notes' => $em->observaciones,
        ];
    }

    public function getAuditLogs(Request $request)
    {
        $page = $request->validate([
            'limit' => 'nullable|integer|min:1|max:500',
            'offset' => 'nullable|integer|min:0',
        ]);
        $query = $this->auditQuery($request);
        return response()->json([
            'total' => (clone $query)->reorder()->count(),
            'logs' => $query->offset($page['offset'] ?? 0)->limit($page['limit'] ?? 50)->get()
                ->map(fn (EmisionRealLog $entry) => $this->auditEntry($entry)),
        ]);
    }

    public function exportAuditCsv(Request $request)
    {
        $query = $this->auditQuery($request);
        return response()->streamDownload(function () use ($query) {
            $stream = fopen('php://output', 'w');
            fwrite($stream, "\xEF\xBB\xBF");
            fputcsv($stream, ['ID', 'Contenido', 'Programa', 'Tipo', 'Archivo', 'Inicio previsto', 'Inicio real', 'Fin real', 'Previsto (ms)', 'Real (ms)', 'Diferencia (ms)', 'Estado', 'Operador', 'Observaciones'], ',', '"', '');
            foreach ($query->lazy(250) as $emision) {
                $entry = $this->auditEntry($emision);
                $values = [$entry['id'], $entry['title'], $entry['program_title'], $entry['event_type'], $entry['file_path'],
                    $entry['planned_start'], $entry['started_at'], $entry['ended_at'], $entry['planned_duration_ms'],
                    $entry['actual_duration_ms'], $entry['discrepancy_ms'], $entry['broadcast_status'], $entry['operator'], $entry['notes']];
                fputcsv($stream, array_map(fn ($value) => is_string($value) && preg_match('/^[\s]*[=+@-]/u', $value)
                    ? "'" . $value : $value, $values), ',', '"', '');
            }
            fclose($stream);
        }, 'as-run.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    public function getAuditStats(Request $request)
    {
        $today = Carbon::today('America/La_Paz');
        $stats = EmisionRealLog::query()->selectRaw(
            "COUNT(*) AS total, COUNT(*) FILTER (WHERE estado_emision = 'EMITIDO_CORRECTO') AS correct,
             COUNT(*) FILTER (WHERE estado_emision IN ('FALLA_TECNICA', 'CORTE_ENERGIA', 'INTERRUPCION_NOTICIOSA', 'NO_EMITIDO')) AS failures,
             COUNT(*) FILTER (WHERE COALESCE(hora_inicio_real, fecha_registro) >= ? AND COALESCE(hora_inicio_real, fecha_registro) < ?) AS today,
             COALESCE(SUM(duracion_real_segundos), 0) AS seconds",
            [$today->toDateTimeString(), $today->copy()->addDay()->toDateTimeString()]
        )->first();

        $result = ['stats' => [
            'total_broadcasts' => (int) $stats->total,
            'today_broadcasts' => (int) $stats->today,
            'successful_broadcasts' => (int) $stats->correct,
            'failed_broadcasts' => (int) $stats->failures,
            'total_duration_hours' => round($stats->seconds / 3600, 2),
            'uptime_percentage' => $stats->total ? round($stats->correct / $stats->total * 100, 1) : null,
        ]];

        if ($request->boolean('chart')) {
            $query = $this->auditQuery($request)->reorder();
            $end = Carbon::parse($request->input('endDate') ?? $today, 'America/La_Paz')->startOfDay();
            $start = $end->copy()->subDays(13);
            if ($request->filled('startDate')) {
                $start = $start->max(Carbon::parse($request->input('startDate'), 'America/La_Paz'));
            }

            $statuses = (clone $query)->selectRaw('estado_emision AS status, COUNT(*) AS count')
                ->groupBy('estado_emision')->orderBy('estado_emision')->pluck('count', 'status');
            $counts = $query->whereRaw('COALESCE(hora_inicio_real, fecha_registro) >= ?', [$start->toDateTimeString()])
                ->whereRaw('COALESCE(hora_inicio_real, fecha_registro) < ?', [$end->copy()->addDay()->toDateTimeString()])
                ->selectRaw('DATE(COALESCE(hora_inicio_real, fecha_registro)) AS day, COUNT(*) AS count')
                ->groupBy('day')->pluck('count', 'day');

            $daily = [];
            for ($day = $start->copy(); $day->lte($end); $day->addDay()) {
                $date = $day->toDateString();
                $daily[] = ['day' => $date, 'count' => (int) ($counts[$date] ?? 0)];
            }

            $result['stats']['chart'] = [
                'statuses' => $statuses->map(fn ($count) => (int) $count)->all(),
                'daily' => $daily,
            ];
        }

        return response()->json($result);
    }

    public function getIncidents()
    {
        $incidentes = ValidacionEmision::with(['itemParrilla.programa', 'inspector'])
            ->whereIn('resultado_qc', ['OBSERVADO', 'RECHAZADO_FALLA_AUDIO', 'RECHAZADO_FALLA_VIDEO', 'RECHAZADO_SIN_MATERIAL'])
            ->orderBy('id', 'desc')
            ->limit(30)
            ->get();

        $list = [];
        foreach ($incidentes as $inc) {
            $list[] = [
                'id' => $inc->id,
                'item_id' => $inc->id_item_parrilla,
                'title' => $inc->itemParrilla?->media_playout['title'] ?? $inc->itemParrilla?->programa?->titulo ?? 'Rechazo QC',
                'incident_type' => 'QC_REJECT',
                'severity' => 'WARNING',
                'details' => $inc->observaciones . ' (Audio: ' . $inc->nivel_audio_db . ' dB, Aspect: ' . $inc->aspect_ratio . ')',
                'created_at' => $inc->fecha_validacion,
                'resolved' => false
            ];
        }

        return response()->json([
            'incidents' => $list
        ]);
    }

    public function playoutCommand(Request $request, $action)
    {
        return response()->json(['message' => 'El transporte se controla desde el reproductor web.'], 501);
    }
}
