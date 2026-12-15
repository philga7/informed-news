// The one failure line a feeder sends. Bot token and chat id come from the env file.
import { redact } from './env.mjs';

/** Send `text` (secrets redacted) to the feeders chat. Returns true when Telegram took it. Never throws. */
export async function sendFailureLine(text, { env, fetch }) {
	const token = env.TELEGRAM_BOT_TOKEN;
	const chatId = env.TELEGRAM_CHAT_ID;
	if (!token || !chatId) return false;
	try {
		const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ chat_id: chatId, text: redact(text, env).replace(/\s+/g, ' ').trim().slice(0, 1000), disable_web_page_preview: true }),
			signal: AbortSignal.timeout(15_000)
		});
		return res.ok;
	} catch {
		return false;
	}
}
