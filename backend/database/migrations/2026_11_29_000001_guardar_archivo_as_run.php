<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('emision_real_log', function (Blueprint $table) {
            $table->text('ruta_archivo')->nullable();
            $table->timestamp('hora_inicio_real')->nullable()->change();
        });
    }

    public function down(): void
    {
        DB::table('emision_real_log')->whereNull('hora_inicio_real')->update(['hora_inicio_real' => DB::raw('fecha_registro')]);
        Schema::table('emision_real_log', function (Blueprint $table) {
            $table->dropColumn('ruta_archivo');
            $table->timestamp('hora_inicio_real')->nullable(false)->change();
        });
    }
};
