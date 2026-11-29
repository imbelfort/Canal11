<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class Canal11DemoSeeder extends Seeder
{
    public function run(): void
    {
        DB::transaction(function (): void {
            $programmer = DB::table('usuario')->where('usuario_sistema', 'programador')->value('id_usuario');
            if ($programmer === null) {
                throw new \RuntimeException('Importa primero el esquema base de Canal11 con su usuario programador.');
            }

            $clients = ['Mercado del Valle', 'Café Horizonte', 'Librería La Estación',
                'Transporte Los Cedros', 'Taller Norte', 'Óptica Mirador', 'Panadería Trigal', 'Vivero Las Lomas'];

            foreach ($clients as $index => $name) {
                $number = $index + 1;
                DB::table('cliente_publicitario')->insertOrIgnore([
                    'nit' => "DEMO-$number",
                    'razon_social' => "$name (Demo)",
                    'email' => "cliente$number@example.com",
                ]);
            }

            $slots = [
                ['DEMO-NOT', 'Noticias de la mañana', 'NOTICIAS', '07:00', '08:00', 'VIVO'],
                ['DEMO-MAG', 'Revista Canal 11', 'ENTRETENIMIENTO', '09:00', '10:00', 'VIVO'],
                ['DEMO-DOC', 'Rutas de Bolivia', 'DOCUMENTAL', '11:00', '12:00', 'GRABADO'],
                ['DEMO-INF', 'Club de inventos', 'INFANTIL', '16:00', '17:00', 'GRABADO'],
                ['DEMO-DEP', 'Resumen deportivo', 'DEPORTES', '20:00', '21:00', 'VIVO'],
            ];

            $programs = [];
            foreach ($slots as [$code, $title, $category, $start, $end, $type]) {
                $categoryId = DB::table('categoria_programa')->where('nombre', $category)->value('id');
                DB::table('programa')->insertOrIgnore([
                    'codigo' => $code,
                    'titulo' => $title,
                    'descripcion' => 'Programa de demostración.',
                    'id_categoria' => $categoryId,
                ]);
                $programs[] = [
                    'id_programa' => DB::table('programa')->where('codigo', $code)->value('id'),
                    'hora_inicio' => $start,
                    'hora_fin' => $end,
                    'tipo_emision' => $type,
                    'observaciones' => 'Programación de demostración.',
                ];
            }

            $today = Carbon::today('America/La_Paz');
            for ($offset = 0; $offset < 7; $offset++) {
                $date = $today->copy()->addDays($offset)->toDateString();
                $channel = 'SENIAL_PRINCIPAL_HD';
                $schedule = DB::table('parrilla')->where('fecha', $date)->where('canal_senial', $channel);
                if ($schedule->exists()) {
                    continue;
                }

                $scheduleId = DB::table('parrilla')->insertGetId([
                    'fecha' => $date,
                    'canal_senial' => $channel,
                    'descripcion' => 'Parrilla de demostración',
                    'id_programador' => $programmer,
                ]);
                foreach ($programs as $program) {
                    DB::table('item_parrilla')->insert($program + ['id_parrilla' => $scheduleId]);
                }
            }
        });
    }
}
