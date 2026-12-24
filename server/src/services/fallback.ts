import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

/** Token del bot Telegram (formato di BotFather) e chat id numerico o @canale. */
export const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;
export const TELEGRAM_CHAT_RE = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/;

/** Messaggio via Telegram Bot API (host fisso: nessun URL fornito dall'utente). */
export async function sendTelegram(token: string, chatId: string, text: string): Promise<void> {
  if (!TELEGRAM_TOKEN_RE.test(token) || !TELEGRAM_CHAT_RE.test(chatId)) throw new Error('Configurazione Telegram non valida');
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { description?: string } | null;
    throw new Error(`Telegram: ${data?.description ?? `errore ${res.status}`}`);
  }
}

let transporter: Transporter | null = null;

export const smtpConfigured = () => Boolean(config.smtp.host && config.smtp.from);

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (!smtpConfigured()) throw new Error('SMTP non configurato sul server');
  transporter ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  await transporter.sendMail({ from: config.smtp.from, to, subject, text });
}
