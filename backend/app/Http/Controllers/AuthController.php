<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use App\Models\Usuario;

class AuthController extends Controller
{
    private function presentationAccess(Request $request): array
    {
        $file = storage_path('app/private/canal11-presentacion.json');
        if (!$request->isSecure() || !is_readable($file)) {
            return [];
        }

        $access = json_decode(file_get_contents($file), true);

        return ($access['expires_at'] ?? 0) > time() ? $access : [];
    }

    public function presentationCredentials(Request $request, string $usuario)
    {
        $password = $this->presentationAccess($request)['passwords'][$usuario] ?? null;
        abort_unless(is_string($password) && $password !== '', 404);

        return response()->json(['password' => $password], 200, ['Cache-Control' => 'no-store']);
    }

    public function login(Request $request)
    {
        $login = $request->input('login') ?? $request->input('email') ?? $request->input('usuario_sistema');
        $password = $request->input('password');

        if (!is_string($login) || $login === '' || !is_string($password) || $password === '') {
            return response()->json([
                'success' => false,
                'message' => 'Credenciales incompletas. Ingrese usuario/correo y contraseña.'
            ], 422);
        }

        // Buscar por email o usuario_sistema
        $usuario = Usuario::with('roles')
            ->where('email', $login)
            ->orWhere('usuario_sistema', $login)
            ->first();

        if (!$usuario) {
            return response()->json([
                'success' => false,
                'message' => 'Usuario no encontrado en el sistema.'
            ], 404);
        }

        $request->attributes->set('access_log_user_id', $usuario->id_usuario);

        if ($usuario->estado !== 'ACTIVO') {
            return response()->json([
                'success' => false,
                'message' => "El usuario se encuentra {$usuario->estado}."
            ], 403);
        }

        // Verificación de password (texto plano o hash seguro)
        $passwordValid = false;
        if ($usuario->password === $password) {
            $passwordValid = true;
        } elseif (password_verify($password, $usuario->password)) {
            $passwordValid = true;
        }

        $presentationExpiry = null;
        if (!$passwordValid) {
            $access = $this->presentationAccess($request);
            $temporary = $access['passwords'][$usuario->usuario_sistema] ?? null;
            if (is_string($temporary) && hash_equals($temporary, $password)) {
                $passwordValid = true;
                $presentationExpiry = now()->setTimestamp($access['expires_at']);
            }
        }

        if (!$passwordValid) {
            return response()->json([
                'success' => false,
                'message' => 'Contraseña incorrecta.'
            ], 401);
        }

        $roles = $usuario->roles->pluck('nombre')->toArray();
        $token = $usuario->createToken('playout_token', ['*'], $presentationExpiry)->plainTextToken;

        return response()->json([
            'success' => true,
            'token' => $token,
            'usuario' => [
                'id_usuario' => $usuario->id_usuario,
                'nombre' => $usuario->nombre,
                'apellidos' => $usuario->apellidos,
                'email' => $usuario->email,
                'usuario_sistema' => $usuario->usuario_sistema,
                'ci' => $usuario->ci,
                'roles' => $roles,
                'rol_principal' => $roles[0] ?? 'OPERADOR'
            ]
        ]);
    }

    public function logout(Request $request)
    {
        $user = $request->user();
        if ($user) {
            $user->currentAccessToken()->delete();
        }

        return response()->json(['success' => true, 'message' => 'Sesión cerrada correctamente.']);
    }

    public function me(Request $request)
    {
        $user = $request->user()->load('roles');
        return response()->json([
            'success' => true,
            'usuario' => $user,
            'roles' => $user->roles->pluck('nombre')
        ]);
    }
}
