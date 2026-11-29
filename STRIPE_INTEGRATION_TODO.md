# Puesta en marcha de Stripe Checkout

El BMS registra un cobro por spot y cliente. El operador indica el concepto acordado y entrega al cliente el QR de PagoFácil o el enlace de Stripe. Cada pauta representa un pase publicitario. Los cobros de esta versión se registran por spot y no consumen pases, calculan tarifas por horario ni autorizan automáticamente la salida al aire.

## Stripe Checkout de página completa

Configura `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` en `backend/.env`.
Laravel usa `APP_URL`, la URL habitual de Canal11, para los retornos después
del pago o la cancelación.

El operador ingresa el monto y elige USD o BOB. Laravel crea una sesión de
pago único con el precio de ese cobro mediante `price_data`. La URL devuelta
por Stripe abre su página de pago y se puede enviar al cliente.
[Referencia de Checkout](https://docs.stripe.com/api/checkout/sessions/create)

## Configuración y pruebas

1. Completa las variables en `backend/.env`. Para Stripe Payments confirma que la cuenta comercial opera en un país admitido. Bolivia no figura en la lista para alta de cuentas de Payments. [Disponibilidad global](https://stripe.com/global)
2. Registra `POST /api/pagos/stripe/webhook` en Stripe con URL HTTPS pública para `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` y `checkout.session.expired`. Usa el secreto de ese endpoint. En desarrollo, Stripe CLI puede reenviar a `localhost:8000/api/pagos/stripe/webhook`. [Webhooks de Checkout](https://docs.stripe.com/checkout/fulfillment.md?ui=full-page)
3. En **Gestión BMS → Programación → Cobros publicitarios**, selecciona un spot, elige Stripe, ingresa el monto y la moneda y genera el enlace. En modo de prueba usa `4242 4242 4242 4242`, una fecha futura y un CVC de tres dígitos. Prueba también cancelar y pulsar **Verificar pago**. [Tarjetas de prueba](https://docs.stripe.com/testing)
4. Verifica que el pago se registre una vez, con el cliente, spot, moneda e importe correctos. La página de retorno informa al cliente. La confirmación contable consulta la sesión de Stripe desde el servidor.
5. El QR funciona en demostración por defecto. Para probar PagoFácil con una cuenta real, configura `PAGOFACIL_SIMULATE_QR=false`, credenciales válidas y su código de pago confirmado. El historial identifica los QR simulados y la recaudación los excluye.
6. Antes de cobrar en producción, confirma la tarifa comercial y los requisitos de facturación. Si se venden varios paquetes, define los precios por paquete y la relación entre cobro y pases contratados.

La integración está en el [servicio Laravel](backend/app/Services/StripeCheckoutService.php), las [rutas API](backend/routes/api.php) y la [vista de cobros](frontend/src/components/BmsViews/CobrosPublicitarios.tsx). Ambos medios usan la tabla `pagos` existente.

[Soporte de Stripe](https://support.stripe.com) · [Stripe MCP](https://docs.stripe.com/mcp)
