<?php

use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    $portal = public_path('bms-app/index.html');
    if (is_file($portal)) {
        return response()->file($portal, ['Cache-Control' => 'no-cache']);
    }

    return view('welcome');
});
