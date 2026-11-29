import { whatsappNumber } from './CobrosPublicitarios';

export function WhatsAppContact({ phone }: { phone: string }) {
  const number = whatsappNumber(phone);
  if (!number) return <>{phone}</>;

  return <a className="client-whatsapp" href={`https://wa.me/${number}`} target="_blank" rel="noreferrer" aria-label={`Abrir WhatsApp para ${phone}`}>
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d="M12 1a11 11 0 0 0-9.5 16.5L1 23l5.7-1.5A11 11 0 1 0 12 1Zm0 20a9 9 0 0 1-4.7-1.3l-.4-.2-3.1.8.8-3.1-.2-.4A9 9 0 1 1 12 21Zm4.9-6.8c-.3-.1-1.6-.8-1.9-.9-.2-.1-.4-.1-.6.2l-.8 1c-.2.2-.3.2-.6.1-1.7-.7-2.8-1.7-3.6-3.1-.2-.3 0-.4.1-.6l.6-.7c.1-.2.1-.4 0-.5l-.8-2c-.2-.5-.4-.5-.6-.5h-.5c-.2 0-.5.1-.7.3-.3.3-.9.9-.9 2.1 0 1.3.9 2.5 1 2.7.2.2 1.9 3 4.7 4 .6.3 1.1.4 1.5.5.6.2 1.2.2 1.7.1.5-.1 1.6-.7 1.8-1.3.2-.6.2-1.1.1-1.2-.1-.1-.3-.2-.5-.3Z" />
    </svg>
    <span>{phone}</span>
  </a>;
}
