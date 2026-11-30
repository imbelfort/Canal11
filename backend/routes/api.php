<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\AccessLogController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\PlayoutBmsController;
use App\Http\Middleware\RequireAdministrator;

/*
|--------------------------------------------------------------------------
| Rutas API - Sistema BMS Playout Canal 11 Grupo 12 SC
|--------------------------------------------------------------------------
*/

// Rutas Públicas de Autenticación
Route::post('/auth/login', [AuthController::class, 'login']);
Route::get('/auth/presentacion/{usuario}', [AuthController::class, 'presentationCredentials'])
    ->whereIn('usuario', ['admin', 'programador', 'contenidos'])->middleware('throttle:30,1');

// Buscador Global tipo Gmail (Público/Autenticado)
Route::get('/search', [PlayoutBmsController::class, 'search'])->middleware('auth:sanctum');

// Rutas de PagoFácil Callback / Consulta
Route::middleware('auth:sanctum')->group(function () {
    Route::get('/pagos', [PlayoutBmsController::class, 'getPagos']);
    Route::post('/pagos/generar-qr', [PlayoutBmsController::class, 'generarPagoQr']);
    Route::get('/pagos/consultar/{transaccionId}', [PlayoutBmsController::class, 'consultarPagoQr']);
    Route::post('/pagos/confirmar/{transaccionId}', [PlayoutBmsController::class, 'confirmarPago']);
    Route::post('/pagos/simular/{transaccionId}', [PlayoutBmsController::class, 'simularPagoQr']);
    Route::post('/pagos/stripe/checkout', [PlayoutBmsController::class, 'createStripeCheckout'])->middleware('throttle:12,1');
});
Route::post('/pagos/callback', [PlayoutBmsController::class, 'handlePagoFacilCallback']);
Route::post('/pagos/stripe/webhook', [PlayoutBmsController::class, 'handleStripeWebhook']);

// Rutas de Playout Web, Auditoría e Incidentes
Route::get('/parrilla/qc', [PlayoutBmsController::class, 'getQualityFiles'])->middleware('auth:sanctum');
Route::post('/parrilla/qc/{archivo}', [PlayoutBmsController::class, 'analyzeQualityFile'])->middleware('auth:sanctum');
Route::patch('/parrilla/qc/{archivo}/aprobar', [PlayoutBmsController::class, 'approveQualityFile'])->middleware('auth:sanctum');
Route::patch('/parrilla/qc/{archivo}/observacion', [PlayoutBmsController::class, 'updateQualityNote'])->middleware('auth:sanctum');
Route::get('/parrilla/archivos', [PlayoutBmsController::class, 'getParrillaFiles'])->middleware('auth:sanctum');
Route::put('/parrilla/archivos/{archivo}/programa', [PlayoutBmsController::class, 'updateMediaProgram'])->middleware('auth:sanctum');
Route::post('/parrilla/archivos', [PlayoutBmsController::class, 'storeParrillaFile'])->middleware('auth:sanctum');
Route::post('/parrilla/bloques', [PlayoutBmsController::class, 'addParrillaBlock'])->middleware('auth:sanctum');
Route::post('/parrilla/media', [PlayoutBmsController::class, 'uploadPlayoutMedia'])->middleware('auth:sanctum');
Route::get('/parrilla/media/{file}', [PlayoutBmsController::class, 'getPlayoutMedia'])
    ->where('file', '[A-Za-z0-9]+\.(?:mp4|webm|ogg|ogv)');
Route::post('/parrilla/emisiones', [PlayoutBmsController::class, 'recordPlayoutCompletion'])->middleware('auth:sanctum');
Route::get('/parrilla/validacion', [PlayoutBmsController::class, 'validatePlayoutParrilla'])->middleware('auth:sanctum');
Route::get('/playlist', [PlayoutBmsController::class, 'getPlayoutPlaylist']);
Route::post('/playlist/replace', [PlayoutBmsController::class, 'replacePlayoutPlaylist'])->middleware('auth:sanctum');
Route::post('/playlist/items', [PlayoutBmsController::class, 'addPlayoutItem'])->middleware('auth:sanctum');
Route::delete('/playlist/items/{id}', [PlayoutBmsController::class, 'deletePlayoutItem'])->middleware('auth:sanctum');
Route::post('/playlist/clear', [PlayoutBmsController::class, 'clearPlayoutPlaylist'])->middleware('auth:sanctum');

Route::get('/audit/export/csv', [PlayoutBmsController::class, 'exportAuditCsv']);
Route::get('/audit/logs', [PlayoutBmsController::class, 'getAuditLogs']);
Route::get('/audit/stats', [PlayoutBmsController::class, 'getAuditStats']);
Route::get('/audit/incidents', [PlayoutBmsController::class, 'getIncidents']);

Route::post('/playout/{action}', [PlayoutBmsController::class, 'playoutCommand']);

// Rutas Operativas del Sistema Playout (CU1 a CU8)
Route::middleware('auth:sanctum')->group(function () {
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::post('/auth/logout', [AuthController::class, 'logout']);
});

// Rutas accesibles para sincronización con frontend
Route::prefix('v1')->group(function () {
    // CU1: Usuarios y Roles
    Route::middleware(['auth:sanctum', RequireAdministrator::class])->group(function () {
        Route::get('/usuarios', [PlayoutBmsController::class, 'getUsuarios']);
        Route::post('/usuarios', [PlayoutBmsController::class, 'createUsuario']);
        Route::put('/usuarios/{id}', [PlayoutBmsController::class, 'updateUsuario']);
        Route::delete('/usuarios/{id}', [PlayoutBmsController::class, 'deleteUsuario']);
        Route::get('/auditoria', [PlayoutBmsController::class, 'getAuditoria']);
        Route::get('/accesos', [AccessLogController::class, 'index']);
    });
    Route::get('/roles', [PlayoutBmsController::class, 'getRoles']);

    // CU2: Catálogo de Programas y Categorías
    Route::get('/categorias', [PlayoutBmsController::class, 'getCategorias']);
    Route::post('/categorias', [PlayoutBmsController::class, 'createCategoria'])->middleware('auth:sanctum');
    Route::get('/programas', [PlayoutBmsController::class, 'getProgramas']);
    Route::post('/programas', [PlayoutBmsController::class, 'createPrograma'])->middleware('auth:sanctum');
    Route::patch('/programas/{programa}/estado', [PlayoutBmsController::class, 'updateProgramaEstado'])->middleware('auth:sanctum');

    // CU3: Parrilla de Programación
    Route::get('/parrillas', [PlayoutBmsController::class, 'getParrillas']);
    Route::get('/parrilla/hoy', [PlayoutBmsController::class, 'getParrillaHoy']);
    Route::middleware('auth:sanctum')->group(function () {
        Route::post('/parrillas', [PlayoutBmsController::class, 'createParrilla']);
        Route::put('/parrillas/{id}/estado', [PlayoutBmsController::class, 'updateParrillaEstado']);
        Route::post('/items', [PlayoutBmsController::class, 'addItemParrilla']);
        Route::delete('/items/{id}', [PlayoutBmsController::class, 'deleteItemParrilla']);
    });

    // CU4: MAM - Materiales de Video
    Route::get('/materiales', [PlayoutBmsController::class, 'getMateriales']);
    Route::post('/materiales', [PlayoutBmsController::class, 'createMaterial']);
    Route::put('/materiales/{id}/estado', [PlayoutBmsController::class, 'updateMaterialEstado']);

    // CU5: Control de Calidad QC
    Route::get('/validaciones', [PlayoutBmsController::class, 'getValidaciones']);
    Route::post('/validaciones', [PlayoutBmsController::class, 'validarItem'])->middleware('auth:sanctum');

    // CU6: Pautas, Spots y Clientes
    Route::get('/clientes', [PlayoutBmsController::class, 'getClientes']);
    Route::post('/clientes', [PlayoutBmsController::class, 'createCliente']);
    Route::patch('/clientes/{cliente}/estado', [PlayoutBmsController::class, 'updateClienteEstado'])->middleware('auth:sanctum');
    Route::patch('/clientes/{cliente}/contacto', [PlayoutBmsController::class, 'updateClienteContacto'])->middleware('auth:sanctum');
    Route::get('/spots', [PlayoutBmsController::class, 'getSpots']);
    Route::post('/spots', [PlayoutBmsController::class, 'createSpot'])->middleware('auth:sanctum');
    Route::patch('/spots/{spot}/estado', [PlayoutBmsController::class, 'updateSpotEstado'])->middleware('auth:sanctum');
    Route::put('/spots/{spot}/archivo', [PlayoutBmsController::class, 'linkSpotFile'])->middleware('auth:sanctum');
    Route::get('/pautas', [PlayoutBmsController::class, 'getPautas']);
    Route::post('/pautas', [PlayoutBmsController::class, 'createPauta'])->middleware('auth:sanctum');
    Route::delete('/pautas/{pauta}', [PlayoutBmsController::class, 'cancelPauta'])->middleware('auth:sanctum');

    // CU7: Emisión Real (As-Run Log)
    Route::get('/emisiones', [PlayoutBmsController::class, 'getEmisiones']);
    Route::post('/emisiones/conciliar', [PlayoutBmsController::class, 'conciliarEmision']);

    // CU8: Reportes Estadísticos
    Route::get('/reportes/general', [PlayoutBmsController::class, 'getReporteGeneral']);

    // Buscador
    Route::get('/search', [PlayoutBmsController::class, 'search'])->middleware('auth:sanctum');
});
